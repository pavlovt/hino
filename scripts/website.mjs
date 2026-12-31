// Generates the Hino section of the website from docs/, README.md and CHANGELOG.md:
//
//   pnpm website <folder of pavlovt.github.io>
//
// It writes projects/hino/ there: a landing page, a page per file in docs/, the examples as
// markdown, and llms.txt and llms-full.txt (built by scripts/llms.mjs). The
// header, with the site's navigation, is taken from the site's home page, and the layout from
// the site's docs.css, which every project's documentation shares. It fails if a
// link in what it wrote leads nowhere. It publishes nothing.
// Adapted from re-runes/scripts/website.mjs.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Marked } from 'marked'
import { createHighlighter } from 'shiki'
import {
  exampleMarkdown,
  examples,
  firstParagraph,
  llmsFull,
  llmsTxt,
  sections as readSections,
} from './llms.mjs'

const COVER = 'hino.png?v=1'

const repo = fileURLToPath(new URL('../', import.meta.url))
if (!process.argv[2]) throw new Error('Usage: pnpm website <folder of pavlovt.github.io>')
const site = resolve(process.argv[2])
const home = readFileSync(join(site, 'index.html'), 'utf8')

const read = (file) => readFileSync(join(repo, file), 'utf8').replaceAll('\r\n', '\n')
const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const plain = (markdown) => markdown.replaceAll('`', '')

const highlighter = await createHighlighter({
  themes: ['github-light', 'github-dark'],
  langs: [
    'ts',
    'json',
    'jsonc',
    'yaml',
    'dockerfile',
    'powershell',
    'bash',
    'markdown',
    'sql',
    'graphql',
    'tsx',
    'vue',
    'svelte',
    'prisma',
  ],
})

function highlight(code, info) {
  const [language] = info.split(' ')
  const file = /\bfile=(\S+)/.exec(info)?.[1]
  const html = highlighter.codeToHtml(code.replace(/\n$/, ''), {
    lang: language || 'text',
    themes: { light: 'github-light', dark: 'github-dark' },
    defaultColor: 'light-dark()',
  })
  return file
    ? `<figure class="sample"><figcaption>${escapeHtml(file)}</figcaption>${html}</figure>\n`
    : `${html}\n`
}

/** The ids that GitHub gives headings, so that links work in both places. */
const anchor = (title) =>
  title
    .toLowerCase()
    .replace(/[^\w\- ]/g, '')
    .replaceAll(' ', '-')

/** A link from a guide to a file of an example, as it is written in docs/. */
const EXAMPLE_FILE = /^\.\.\/examples\/([\w-]+)\/(?:[\w.-]+\.ts|README\.md)$/

/** A link to another file of an example, which is published as it is. */
const EXAMPLE_OTHER = /^\.\.\/(examples\/[\w-]+\/[\w.-]+\.jsonc?)$/
// A chart of a docs page, such as benchmarks/latency.svg: published beside the page's markdown.
const CHART = /^[\w-]+\/[\w-]+\.svg$/

/** Where a link written in a docs page leads on the site, seen from that page. */
function rewrite(href, page) {
  const up = page === 'README' ? '' : '../'
  // A file of an example: on the site an example is one markdown page with its files.
  const example = EXAMPLE_FILE.exec(href)
  if (example) return `${up}../examples/${example[1]}.md`
  if (EXAMPLE_OTHER.test(href)) return `${up}${href}`
  if (href === '../examples/README.md') return `${up}${href}`
  const found = /^([\w-]+)\.md(#.*)?$/i.exec(href)
  if (!found) return href
  const [, name, hash = ''] = found
  return `${up}${name === 'README' ? '' : `${name}/`}${hash}` || './'
}

/** True for a link that runs code or carries a document, which a docs page never needs. */
const unsafe = (href) =>
  /^(javascript|vbscript|data):/i.test(
    [...href].filter((char) => char.charCodeAt(0) > 32 && char.charCodeAt(0) !== 127).join(''),
  )

function render(markdown, page) {
  const ids = new Map()
  const marked = new Marked({
    renderer: {
      code: ({ text, lang }) => highlight(`${text}\n`, lang ?? ''),
      heading({ tokens, depth, text }) {
        // The second heading with the same text gets -1, the third -2, as on GitHub, so ids stay unique.
        const base = anchor(text)
        const seen = ids.get(base) ?? 0
        ids.set(base, seen + 1)
        if (seen)
          console.warn(`${page}: two headings make the id "${base}"; the later one is "${base}-${seen}"`)
        return `<h${depth} id="${seen ? `${base}-${seen}` : base}">${this.parser.parseInline(tokens)}</h${depth}>\n`
      },
      link({ href, tokens }) {
        if (unsafe(href)) {
          console.warn(`${page}: link to "${href}" left out; only its text is kept`)
          return this.parser.parseInline(tokens)
        }
        return `<a href="${escapeHtml(rewrite(href, page))}">${this.parser.parseInline(tokens)}</a>`
      },
      image({ href, text }) {
        if (unsafe(href)) {
          console.warn(`${page}: image "${href}" left out; only its text is kept`)
          return escapeHtml(text)
        }
        // A page is one folder below docs/, where its markdown file is.
        const src = CHART.test(href) && page !== 'README' ? `../${href}` : href
        return `<img src="${escapeHtml(src)}" alt="${escapeHtml(text)}">`
      },
    },
  })
  return marked
    .parse(markdown)
    .replaceAll('<table>', '<div class="table-scroll"><table>')
    .replaceAll('</table>', '</table></div>')
}

/** The site's header, seen from `depth` folders down, with Hino current. */
function header(depth) {
  const found = /<header class="site-header">[\s\S]*?<\/header>/.exec(home)
  if (!found) throw new Error('no header in the home page of the site')
  const up = '../'.repeat(depth)
  const html = found[0]
    .replaceAll(' aria-current="page"', '')
    .replace(/href="(?![a-z]+:|#)([^"]*)"/g, (_, href) => `href="${up}${href.replace(/^\.\//, '')}"`)
  const current = `href="${up}projects/hino/"`
  if (!html.includes(current)) throw new Error('the home page navigation has no link to projects/hino/')
  return html.replace(current, `${current} aria-current="page"`)
}

const ORIGIN = 'https://pavlovt.github.io/'

/** The first paragraph of a page, as plain text of about 160 characters, for its description. */
function summary(markdown, title, name) {
  if (name === 'README')
    return 'Hino documentation: controllers, dependency injection, validation, guards, lifecycle and jobs for Hono, with standard decorators.'
  if (name === 'changelog') return 'Hino changelog: what changed in each release, newest first.'
  const text = firstParagraph(markdown)
  if (!text) return `Hino documentation: ${title}.`
  const sentence = text.length <= 160 ? text : `${text.slice(0, 157).replace(/\s+\S*$/, '')}…`
  return `Hino ${title}: ${sentence}`
}

// A docs page names its markdown copy and llms.txt, for AI tools. The index page's copy is README.md.
function aiLinks(path) {
  const page = /^projects\/hino\/docs\/(?:([\w-]+)\/)?$/.exec(path)
  if (!page) return ''
  return `
<link rel="alternate" type="text/markdown" href="${ORIGIN}projects/hino/docs/${page[1] ?? 'README'}.md">
<link rel="describedby" type="text/plain" href="${ORIGIN}projects/hino/llms.txt" title="llms.txt">`
}

function document_(depth, title, description, body, path) {
  const up = '../'.repeat(depth)
  const style = /href="(style\.css[^"]*)"/.exec(home)?.[1] ?? 'style.css'
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<script>try { document.querySelector('meta[name="color-scheme"]').content = localStorage.getItem('color-scheme') ?? 'light dark'; } catch {}</script>
<title>${escapeHtml(title)} · pavlovt</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${ORIGIN}${path}">${aiLinks(path)}
<meta property="og:type" content="website">
<meta property="og:site_name" content="pavlovt">
<meta property="og:title" content="${escapeHtml(title)} · pavlovt">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${ORIGIN}${path}">
<meta property="og:image" content="${ORIGIN}covers/${COVER}">
<meta name="twitter:card" content="summary">
<link rel="stylesheet" href="${up}${style}">
<link rel="stylesheet" href="${up}docs.css">
<script src="${up}theme.js" defer></script>
</head>
<body>
${header(depth)}

${body}

<footer class="site-footer">
  <div class="wrap"><a href="${up}">← All projects</a></div>
</footer>
</body>
</html>
`
}

// The sidebar is the index of docs/: its categories, their subcategories and the pages of each.
const sections = readSections()
// The changelog is the repository's CHANGELOG.md, not a file in docs/.
const changelog = { title: 'Changelog', name: 'changelog' }
sections.find((section) => section.title === 'Reference').pages.push(changelog)
const pages = sections.flatMap((section) => section.pages)

// It links to the guides from the root of the repository, and the page is among the guides.
const changelogMarkdown = () => read('CHANGELOG.md').replace(/\]\(docs\/([\w-]+\.md)/g, ']($1')

/** The categories in a menu. Only the one with the current page is open; on the index, the first. */
function sidebar(current) {
  const up = current === 'README' ? '' : '../'
  const open = (sections.find(({ pages }) => pages.some(({ name }) => name === current)) ?? sections[0])
    .category
  const list = ({ group, pages }) =>
    `${group ? `<p>${escapeHtml(group)}</p>\n` : ''}<ul>\n${pages
      .map(
        ({ title, name }) =>
          `<li><a href="${up}${name}/"${name === current ? ' aria-current="page"' : ''}>${escapeHtml(plain(title))}</a></li>`,
      )
      .join('\n')}\n</ul>`
  return [...new Set(sections.map(({ category }) => category))]
    .map(
      (category) =>
        `<details class="docs-group"${category === open ? ' open' : ''}>\n<summary>${escapeHtml(category)}</summary>\n${sections
          .filter((section) => section.category === category)
          .map(list)
          .join('\n')}\n</details>`,
    )
    .join('\n')
}

/** Where a page is: its category and subcategory, as links to their lists on the index. */
function path(name) {
  const section = sections.find(({ pages }) => pages.some((page) => page.name === name))
  if (!section) return ''
  const links = [section.category, section.group]
    .filter(Boolean)
    .map((title) => `<a href="../#${anchor(title)}">${escapeHtml(title)}</a>`)
  return `<nav class="docs-path" aria-label="Category">${links.join(' <span aria-hidden="true">›</span> ')}</nav>\n`
}

/** The parts of a long page, before the first of them. The versions of the changelog are not parts. */
function withContents(html, markdown, name) {
  const parts = [...html.matchAll(/^<h2 id="([^"]*)">(.*?)<\/h2>$/gm)]
  if (name === 'README' || name === 'changelog' || parts.length < 5 || markdown.split(/\s+/).length < 1000)
    return html
  const items = parts.map(
    ([, id, title]) => `<li><a href="#${id}">${title.replace(/<\/?a\b[^>]*>/g, '')}</a></li>`,
  )
  const contents = `<nav class="docs-contents" aria-labelledby="on-this-page">\n<p id="on-this-page">On this page</p>\n<ul>\n${items.join('\n')}\n</ul>\n</nav>\n`
  return html.slice(0, parts[0].index) + contents + html.slice(parts[0].index)
}

// Runs right after the menu is parsed, so the page does not appear first with the menu at its top.
const SHOW_CURRENT = `<script>
{
  const menu = document.querySelector('.docs-side');
  const current = menu.querySelector('[aria-current="page"]');
  if (current && current.offsetTop > menu.clientHeight * 0.8) menu.scrollTop = current.offsetTop - menu.clientHeight / 2;
}
</script>`

function docsPage(name) {
  const markdown = name === 'changelog' ? changelogMarkdown() : read(`docs/${name}.md`)
  const title = plain(/^# (.+)$/m.exec(markdown)?.[1] ?? name)
  const index = pages.findIndex((page) => page.name === name)
  const turn = (page, label) =>
    page ? `<a href="../${page.name}/">${label} ${escapeHtml(plain(page.title))}</a>` : '<span></span>'
  const turns =
    index < 0
      ? ''
      : `<nav class="turns">${turn(pages[index - 1], '←')}${turn(pages[index + 1], 'Next:')}</nav>`
  const depth = name === 'README' ? 3 : 4
  return document_(
    depth,
    name === 'README' ? 'Hino documentation' : `${title} · Hino`,
    summary(markdown, title, name),
    `<div class="wrap docs">
<details class="docs-menu">
<summary>Documentation pages</summary>
${sidebar(name)}
</details>
<nav class="docs-side" aria-label="Documentation">
${sidebar(name)}
</nav>
${SHOW_CURRENT}
<main>
${path(name)}${withContents(render(markdown, name), markdown, name)}${turns}
</main>
</div>`,
    name === 'README' ? 'projects/hino/docs/' : `projects/hino/docs/${name}/`,
  )
}

function landing() {
  const samples = [...read('README.md').matchAll(/^```(\w+) ?(.*)\n([\s\S]*?)^```/gm)].map(
    ([, language, info, code]) => ({ language, info, code }),
  )
  const sample = (file) => {
    const found = samples.find((s) => s.info === `file=${file}`)
    if (!found) throw new Error(`README.md has no sample ${file}`)
    return highlight(found.code, `${found.language} ${found.info}`)
  }
  return document_(
    2,
    'Hino: an application layer for Hono',
    'Hino adds controllers, dependency injection, validation, guards, lifecycle and jobs to Hono, with Nest-style names on standard decorators.',
    `<main class="wrap">
  <div class="hero">
    <div>
    <h1>Hino</h1>
    <p class="lead"><strong>An application layer for Hono.</strong> Controllers, dependency injection, validation, guards and lifecycle, with Nest's decorator names on standard decorators. No <code>reflect-metadata</code>, and the result is still a plain Hono app. MIT licensed. On npm, before 1.0; these pages describe version ${JSON.parse(read('package.json')).version}.</p>
    <div class="actions">
      <a class="button" href="docs/">Documentation</a>
      <a class="button secondary" href="docs/getting-started/">Getting started</a>
      <a class="button secondary" href="docs/coming-from-nest/">Coming from Nest</a>
    </div>
    </div>
    <img class="hero-cover" src="../../covers/${COVER}" width="300" height="450" alt="">
  </div>

  <h2>Install</h2>
  <p>A small working project to start from:</p>
${highlight('pnpm create hinojs my-app\n', 'powershell')}  <p>Or add it to a project of yours:</p>
${highlight('pnpm add hinojs hono\n', 'powershell')}
  <h2>One declaration per route</h2>
  <p>A route's schemas validate the request, give the handler its types and filter the response. A handler whose types disagree with its schemas does not compile.</p>
${sample('users.controller.ts')}
  <h2>Still a Hono app</h2>
  <p>Hino registers onto a plain Hono instance, so every Hono middleware and helper keeps working. On Node, <code>listen</code> adds graceful shutdown.</p>
${sample('main.ts')}
  <h2>Tests replace any service</h2>
${sample('users.test.ts')}
  <h2>What you get</h2>
  <ul class="features">
    <li><strong><a href="docs/dependency-injection/">Dependency injection</a></strong> without modules: <code>@Injectable()</code> and <code>inject()</code>, three scopes, errors at boot.</li>
    <li><strong><a href="docs/validation/">Contracts</a></strong> from any Standard Schema library: zod, valibot or arktype.</li>
    <li><strong><a href="docs/guards/">Guards you can audit:</a></strong> <code>@UseGuards</code>, <code>@Public</code>, <code>@Roles</code>, and a mode that refuses to boot with an undeclared route.</li>
    <li><strong><a href="docs/errors/">Errors</a></strong> as <code>application/problem+json</code>.</li>
    <li><strong><a href="docs/configuration/">Typed configuration</a></strong> checked at boot.</li>
    <li><strong><a href="docs/lifecycle/">Lifecycle:</a></strong> startup and shutdown hooks, a health endpoint and graceful shutdown.</li>
    <li><strong><a href="docs/jobs/">Scheduled jobs</a> and <a href="docs/events/">events:</a></strong> <code>@Cron</code>, <code>@Interval</code> and typed in-process events, with the same injected services.</li>
    <li><strong><a href="docs/queues/">Queues</a></strong> with typed payloads and retries, in memory or in Redis through BullMQ.</li>
    <li><strong><a href="docs/openapi/">OpenAPI 3.1</a></strong> generated from the same route schemas, with a Swagger UI page.</li>
    <li><strong><a href="docs/client/">A typed client</a></strong> whose calls are checked against the controllers.</li>
    <li><strong><a href="docs/performance/">Close to plain Hono:</a></strong> 84% of its speed or more on the three routes of the repository's in-process benchmark, because the work is done at boot.</li>
    <li><strong><a href="docs/graphql/">GraphQL</a></strong> behind the same guards, with services as resolvers and limits that are on by default: <code>hinojs/graphql</code>.</li>
    <li><strong><a href="docs/deployment/">Behind a load balancer</a></strong>, on Kubernetes and on a <a href="docs/instances/#redis-cluster">Redis Cluster</a>.</li>
    <li><strong><a href="docs/runtimes/">Bun, Deno, AWS Lambda and Azure Functions</a></strong> besides Node, with limits that the guide lists. The Azure Functions handler was called on Node, not on an Azure host.</li>
    <li><strong><a href="docs/cloudflare/">Cloudflare Workers:</a></strong> tried on Cloudflare's runtime on a developer's machine, not on a real account.</li>
  </ul>
  <p>Hino uses standard decorators, which build tools support unevenly. Check <a href="docs/build-tools/">Build tools</a> before you start; Vitest 5 and Vite 8 need a one-line plugin.</p>
</main>`,
    'projects/hino/',
  )
}

const written = new Map()
function write(file, text) {
  const path = join(site, 'projects', 'hino', file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  written.set(path, text)
}

write('index.html', landing())
write('docs/index.html', docsPage('README'))
for (const { name } of pages) write(`docs/${name}/index.html`, docsPage(name))

for (const { name } of pages) {
  if (name === 'changelog') continue
  const markdown = read(`docs/${name}.md`)
  for (const [, file] of markdown.matchAll(/\]\(\.\.\/(examples\/[\w-]+\/[\w.-]+\.jsonc?)\)/g)) {
    write(file, read(file))
  }
  for (const [, file] of markdown.matchAll(/!\[[^\]]*\]\(([\w-]+\/[\w-]+\.svg)\)/g)) {
    write(`docs/${file}`, read(`docs/${file}`))
  }
}

// The markdown of each page, next to its folder, and llms.txt and llms-full.txt for AI assistants.
const SITE_DOCS = `${ORIGIN}projects/hino/docs/`
const SITE_EXAMPLES = `${ORIGIN}projects/hino/examples/`
const markdownOf = (name) =>
  name === 'changelog'
    ? changelogMarkdown()
    : read(`docs/${name}.md`)
        .replace(/\]\(\.\.\/examples\/([\w-]+)\/(?:[\w.-]+\.ts|README\.md)\)/g, `](${SITE_EXAMPLES}$1.md)`)
        .replace(/\]\(\.\.\/examples\/([\w-]+\/[\w.-]+\.jsonc?)\)/g, `](${SITE_EXAMPLES}$1)`)
// A link to the index of the examples stays relative: docs/ and examples/ are side by side on the site too.
write('docs/README.md', markdownOf('README'))
for (const { name } of pages) write(`docs/${name}.md`, markdownOf(name))

// The examples: each as one markdown page with its files, and their index by task.
for (const example of examples()) write(`examples/${example.name}.md`, exampleMarkdown(example))
write(
  'examples/README.md',
  read('examples/README.md')
    .replace(/\]\(([\w-]+)\/(?:app(?:\.test)?\.ts|README\.md)\)/g, ']($1.md)')
    .replace(/\]\(\.\.\/docs\/([\w-]+\.md)\)/g, `](${SITE_DOCS}$1)`),
)

const changelogEntry = { ...changelog, blurb: 'What changed in each release, newest first.' }
// Links to other pages become absolute, so a page makes sense on its own in one long file.
// A link with an anchor goes to the page on the site, where the anchor works; one without goes to the .md.
const absolute = (markdown, name) =>
  markdown
    .split(/(^```[\s\S]*?^```)/m)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\]\(([\w-]+)\.md(#[^)]*)?\)/g, (_, page, hash) =>
              hash ? `](${SITE_DOCS}${page}/${hash})` : `](${SITE_DOCS}${page}.md)`,
            )
            .replace(/\]\((#[^)\s]*)\)/g, `](${SITE_DOCS}${name}/$1)`)
            .replace(/\]\(([\w-]+\/[\w-]+\.svg)\)/g, `](${SITE_DOCS}$1)`),
    )
    .join('')
const full = llmsFull({
  guideText: (name) =>
    absolute(markdownOf(name), name).replace(/^(# .+)\n/, `$1\n\nURL: ${SITE_DOCS}${name}.md\n`),
  extra: [changelog],
})
const index = llmsTxt({
  guide: (name) => `${SITE_DOCS}${name}.md`,
  example: (name) => `${SITE_EXAMPLES}${name}.md`,
  examplesIndex: `${SITE_EXAMPLES}README.md`,
  markdownOf,
  extra: [changelogEntry],
})
// The site's llms.txt says how large llms-full.txt is, as some tools cannot load all of it.
const size = (Buffer.byteLength(full) / 1e6).toFixed(2)
write('llms-full.txt', full)
write(
  'llms.txt',
  index.replace(
    '\n## ',
    `\nEverything in one file: ${ORIGIN}projects/hino/llms-full.txt (${size} MB)\n\n## `,
  ),
)

// Every link and image that stays on the site must lead somewhere.
const broken = []
for (const [file, text] of written) {
  if (!file.endsWith('.html')) continue
  const markup = text.replace(/<pre[\s\S]*?<\/pre>/g, '')
  for (const [, target] of markup.matchAll(/(?:href|src)="([^"]*)"/g)) {
    if (/^([a-z]+:|\/\/)/.test(target)) continue
    const [path, hash] = target.split('#')
    let found = path ? resolve(dirname(file), path.split('?')[0]) : file
    if (path.endsWith('/') || path === '' || path === '.') found = path ? join(found, 'index.html') : found
    if (!existsSync(found)) broken.push(`${file}: ${target}`)
    else if (hash && !readFileSync(found, 'utf8').includes(`id="${hash}"`)) {
      broken.push(`${file}: no #${hash} in ${target}`)
    }
  }
}
// The links in the markdown copies and the llms files: a relative .md link or a link into this
// section of the site must lead to a file that was written.
for (const [file, text] of written) {
  if (!/\.(md|txt)$/.test(file)) continue
  const prose = text.replace(/^```[\s\S]*?^```/gm, '')
  for (const match of prose.matchAll(/\]\(([^)\s]+)\)|^URL: (\S+)$/gm)) {
    const target = match[1] ?? match[2]
    const [url, hash] = target.split('#')
    const local = url.startsWith(`${ORIGIN}projects/hino/`)
      ? join(site, url.slice(ORIGIN.length), url.endsWith('/') ? 'index.html' : '')
      : /^[\w-]+\.md$/.test(url)
        ? join(dirname(file), url)
        : null
    if (local && !written.has(local)) broken.push(`${file}: ${target}`)
    else if (local && hash && local.endsWith('.html') && !written.get(local).includes(`id="${hash}"`)) {
      broken.push(`${file}: no #${hash} in ${target}`)
    }
  }
}
if (broken.length) throw new Error(`broken links:\n${broken.join('\n')}`)
const sitemap = existsSync(join(site, 'sitemap.xml')) ? readFileSync(join(site, 'sitemap.xml'), 'utf8') : ''
const unlisted = [...written.keys()]
  .filter((file) => file.endsWith('index.html'))
  .map((file) => `${ORIGIN}${relative(site, dirname(file)).replaceAll('\\', '/')}/`)
  .filter((url) => sitemap && !sitemap.includes(`<loc>${url}</loc>`))
if (unlisted.length) console.warn(`not in sitemap.xml of the site:\n${unlisted.join('\n')}`)
if (!existsSync(join(site, '.nojekyll'))) {
  console.warn(
    'add an empty .nojekyll to the site root, or GitHub Pages renders the .md copies and llms.txt links 404',
  )
}
console.log(`${written.size} files in ${join(site, 'projects', 'hino')}, no broken links`)

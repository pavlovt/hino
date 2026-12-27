// Generates the Hino section of the website from docs/, README.md and CHANGELOG.md:
//
//   pnpm website <folder of pavlovt.github.io>
//
// It writes projects/hino/ there: a landing page, a page per file in docs/, the examples as
// markdown, and llms.txt and llms-full.txt (built by scripts/llms.mjs). The
// header, with the site's navigation, is taken from the site's home page. It fails if a
// link in what it wrote leads nowhere. It publishes nothing.
// Adapted from re-runes/scripts/website.mjs.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import { createHighlighter } from 'shiki';
import { exampleMarkdown, examples, llmsFull, llmsTxt } from './llms.mjs';

const COVER = 'hino.png?v=1';

const repo = fileURLToPath(new URL('../', import.meta.url));
if (!process.argv[2]) throw new Error('Usage: pnpm website <folder of pavlovt.github.io>');
const site = resolve(process.argv[2]);
const home = readFileSync(join(site, 'index.html'), 'utf8');

const read = (file) => readFileSync(join(repo, file), 'utf8').replaceAll('\r\n', '\n');
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const plain = (markdown) => markdown.replaceAll('`', '');

const highlighter = await createHighlighter({
  themes: ['github-light', 'github-dark'],
  langs: ['ts', 'json', 'jsonc', 'yaml', 'dockerfile', 'powershell', 'bash', 'markdown', 'sql'],
});

function highlight(code, info) {
  const [language] = info.split(' ');
  const file = /\bfile=(\S+)/.exec(info)?.[1];
  const html = highlighter.codeToHtml(code.replace(/\n$/, ''), {
    lang: language || 'text',
    themes: { light: 'github-light', dark: 'github-dark' },
    defaultColor: 'light-dark()',
  });
  return file ? `<figure class="sample"><figcaption>${escape(file)}</figcaption>${html}</figure>\n` : `${html}\n`;
}

/** The ids that GitHub gives headings, so that links work in both places. */
const anchor = (title) => title.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-');

/** A link from a guide to a file of an example, as it is written in docs/. */
const EXAMPLE_FILE = /^\.\.\/examples\/([\w-]+)\/(?:app(?:\.test)?\.ts|README\.md)$/;

/** A link to another file of an example, which is published as it is. */
const EXAMPLE_OTHER = /^\.\.\/(examples\/[\w-]+\/[\w.-]+\.jsonc?)$/;
// A chart of a docs page, such as benchmarks/latency.svg: published beside the page's markdown.
const CHART = /^[\w-]+\/[\w-]+\.svg$/;

/** Where a link written in a docs page leads on the site, seen from that page. */
function rewrite(href, page) {
  const up = page === 'README' ? '' : '../';
  // A file of an example: on the site an example is one markdown page with its files.
  const example = EXAMPLE_FILE.exec(href);
  if (example) return `${up}../examples/${example[1]}.md`;
  if (EXAMPLE_OTHER.test(href)) return `${up}${href}`;
  if (href === '../examples/README.md') return `${up}${href}`;
  const found = /^([\w-]+)\.md(#.*)?$/i.exec(href);
  if (!found) return href;
  const [, name, hash = ''] = found;
  return `${up}${name === 'README' ? '' : `${name}/`}${hash}` || './';
}

/** True for a link that runs code or carries a document, which a docs page never needs. */
const unsafe = (href) =>
  /^(javascript|vbscript|data):/i.test([...href].filter((char) => char.charCodeAt(0) > 32 && char.charCodeAt(0) !== 127).join(''));

function render(markdown, page) {
  const ids = new Map();
  const marked = new Marked({
    renderer: {
      code: ({ text, lang }) => highlight(`${text}\n`, lang ?? ''),
      heading({ tokens, depth, text }) {
        // The second heading with the same text gets -1, the third -2, as on GitHub, so ids stay unique.
        const base = anchor(text);
        const seen = ids.get(base) ?? 0;
        ids.set(base, seen + 1);
        if (seen) console.warn(`${page}: two headings make the id "${base}"; the later one is "${base}-${seen}"`);
        return `<h${depth} id="${seen ? `${base}-${seen}` : base}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
      link({ href, tokens }) {
        if (unsafe(href)) {
          console.warn(`${page}: link to "${href}" left out; only its text is kept`);
          return this.parser.parseInline(tokens);
        }
        return `<a href="${escape(rewrite(href, page))}">${this.parser.parseInline(tokens)}</a>`;
      },
      image({ href, text }) {
        if (unsafe(href)) {
          console.warn(`${page}: image "${href}" left out; only its text is kept`);
          return escape(text);
        }
        // A page is one folder below docs/, where its markdown file is.
        const src = CHART.test(href) && page !== 'README' ? `../${href}` : href;
        return `<img src="${escape(src)}" alt="${escape(text)}">`;
      },
    },
  });
  return marked
    .parse(markdown)
    .replaceAll('<table>', '<div class="table-scroll"><table>')
    .replaceAll('</table>', '</table></div>');
}

/** The site's header, seen from `depth` folders down, with Hino current. */
function header(depth) {
  const found = /<header class="site-header">[\s\S]*?<\/header>/.exec(home);
  if (!found) throw new Error('no header in the home page of the site');
  const up = '../'.repeat(depth);
  const html = found[0]
    .replaceAll(' aria-current="page"', '')
    .replace(/href="(?![a-z]+:|#)([^"]*)"/g, (_, href) => `href="${up}${href.replace(/^\.\//, '')}"`);
  const current = `href="${up}projects/hino/"`;
  if (!html.includes(current)) throw new Error('the home page navigation has no link to projects/hino/');
  return html.replace(current, `${current} aria-current="page"`);
}

const ORIGIN = 'https://pavlovt.github.io/';

/** The first paragraph of a page, as plain text of about 160 characters, for its description. */
function summary(markdown, title, name) {
  if (name === 'README') return 'Hino documentation: controllers, dependency injection, validation, guards, lifecycle and jobs for Hono, with standard decorators.';
  if (name === 'changelog') return 'Hino changelog: what changed in each release, newest first.';
  const paragraph = markdown
    .replace(/```[\s\S]*?```/g, '')
    .split(/\n\n+/)
    .map((block) => block.trim())
    .find((block) => block && !/^(#|[-*>|]|\d+\.|<)/.test(block));
  if (!paragraph) return `Hino documentation: ${title}.`;
  const text = plain(paragraph.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_]/g, '')).replace(/\s+/g, ' ');
  const sentence = text.length <= 160 ? text : `${text.slice(0, 157).replace(/\s+\S*$/, '')}…`;
  return `Hino ${title}: ${sentence}`;
}

function document_(depth, title, description, body, path) {
  const up = '../'.repeat(depth);
  const style = /href="(style\.css[^"]*)"/.exec(home)?.[1] ?? 'style.css';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<script>try { document.querySelector('meta[name="color-scheme"]').content = localStorage.getItem('color-scheme') ?? 'light dark'; } catch {}</script>
<title>${escape(title)} · pavlovt</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${ORIGIN}${path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="pavlovt">
<meta property="og:title" content="${escape(title)} · pavlovt">
<meta property="og:description" content="${escape(description)}">
<meta property="og:url" content="${ORIGIN}${path}">
<meta property="og:image" content="${ORIGIN}covers/${COVER}">
<meta name="twitter:card" content="summary">
<link rel="stylesheet" href="${up}${style}">
<link rel="stylesheet" href="${up}projects/hino/docs.css">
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
`;
}

// The sidebar is the index of docs/: its sections and their lists of pages.
const sections = [];
for (const line of read('docs/README.md').split('\n')) {
  const section = /^## (.+)$/.exec(line)?.[1];
  const entry = /^- \[(.+)\]\(([\w-]+)\.md\)$/.exec(line);
  if (section) sections.push({ title: section, pages: [] });
  else if (entry) sections.at(-1).pages.push({ title: entry[1], name: entry[2] });
}
// The changelog is the repository's CHANGELOG.md, not a file in docs/.
const changelog = { title: 'Changelog', name: 'changelog' };
sections.find((section) => section.title === 'Reference').pages.push(changelog);
const pages = sections.flatMap((section) => section.pages);

// It links to the guides from the root of the repository, and the page is among the guides.
const changelogMarkdown = () => read('CHANGELOG.md').replace(/\]\(docs\/([\w-]+\.md)/g, ']($1');

function sidebar(current) {
  const up = current === 'README' ? '' : '../';
  return sections
    .map(
      (section) =>
        `<p>${escape(section.title)}</p>\n<ul>\n${section.pages
          .map(
            ({ title, name }) =>
              `<li><a href="${up}${name}/"${name === current ? ' aria-current="page"' : ''}>${escape(plain(title))}</a></li>`,
          )
          .join('\n')}\n</ul>`,
    )
    .join('\n');
}

function docsPage(name) {
  const markdown = name === 'changelog' ? changelogMarkdown() : read(`docs/${name}.md`);
  const title = plain(/^# (.+)$/m.exec(markdown)?.[1] ?? name);
  const index = pages.findIndex((page) => page.name === name);
  const turn = (page, label) =>
    page ? `<a href="../${page.name}/">${label} ${escape(plain(page.title))}</a>` : '<span></span>';
  const turns =
    index < 0 ? '' : `<nav class="turns">${turn(pages[index - 1], '←')}${turn(pages[index + 1], 'Next:')}</nav>`;
  const depth = name === 'README' ? 3 : 4;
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
<main>
${render(markdown, name)}${turns}
</main>
</div>`,
    name === 'README' ? 'projects/hino/docs/' : `projects/hino/docs/${name}/`,
  );
}

function landing() {
  const samples = [...read('README.md').matchAll(/^```(\w+) ?(.*)\n([\s\S]*?)^```/gm)].map(
    ([, language, info, code]) => ({ language, info, code }),
  );
  const sample = (file) => {
    const found = samples.find((s) => s.info === `file=${file}`);
    if (!found) throw new Error(`README.md has no sample ${file}`);
    return highlight(found.code, `${found.language} ${found.info}`);
  };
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
    <li><strong><a href="docs/performance/">Close to plain Hono:</a></strong> 91% of its speed or more in the repository's in-process benchmark, because the work is done at boot.</li>
    <li><strong><a href="docs/graphql/">GraphQL</a></strong> behind the same guards, with services as resolvers and limits that are on by default: <code>hinojs/graphql</code>.</li>
    <li><strong><a href="docs/deployment/">Behind a load balancer</a></strong>, on Kubernetes and on a <a href="docs/instances/#redis-cluster">Redis Cluster</a>.</li>
    <li><strong><a href="docs/runtimes/">Bun, Deno, AWS Lambda and Azure Functions</a></strong> besides Node, with limits that the guide lists. The Azure Functions handler was called on Node, not on an Azure host.</li>
    <li><strong><a href="docs/cloudflare/">Cloudflare Workers:</a></strong> tried on Cloudflare's runtime on a developer's machine, not on a real account.</li>
  </ul>
  <p>Hino uses standard decorators, which build tools support unevenly. Check <a href="docs/build-tools/">Build tools</a> before you start; Vitest 5 and Vite 8 need a one-line plugin.</p>
</main>`,
    'projects/hino/',
  );
}

const STYLE = `/* Generated by hino/scripts/website.mjs. */
.shiki { background: var(--code-bg) !important; }
.docs h1 code, .docs h2 code, .docs h3 code { font-size: inherit; background: none; padding: 0; }
.sample { margin: 1rem 0; }
.sample figcaption { font: 0.8rem/1.4 ui-monospace, Consolas, monospace; color: var(--muted); padding: 0.3rem 1rem; border: 1px solid var(--border); border-bottom: 0; border-radius: 8px 8px 0 0; }
.sample pre { margin: 0; border-radius: 0 0 8px 8px; }

.wrap.docs { max-width: 76rem; display: grid; grid-template-columns: 15rem minmax(0, 1fr); gap: 2.5rem; align-items: start; }
.docs main { min-width: 0; overflow-wrap: break-word; }
.docs main img { display: block; max-width: 100%; height: auto; }
.docs-side { padding-block: 2.5rem 2rem; position: sticky; top: 0; max-height: 100vh; overflow-y: auto; font-size: 0.95rem; }
.docs-side p, .docs-menu p { margin: 1.1rem 0 0.3rem; font-weight: 600; }
.docs-side p:first-child { margin-top: 0; }
.docs-side ul, .docs-menu ul { list-style: none; margin: 0; padding: 0; }
.docs-side a, .docs-menu a { display: block; padding: 0.15rem 0; color: var(--muted); text-decoration: none; }
.docs-side a:hover, .docs-menu a:hover, .docs-side a[aria-current="page"], .docs-menu a[aria-current="page"] { color: var(--text); }
.docs-side a[aria-current="page"], .docs-menu a[aria-current="page"] { font-weight: 600; }
.docs-menu { display: none; }
.docs .turns { display: flex; justify-content: space-between; gap: 1rem; margin-top: 3rem; padding-top: 1rem; border-top: 1px solid var(--border); }

@media (width < 52rem) {
  .wrap.docs { display: block; }
  .docs-side { display: none; }
  .docs-menu { display: block; margin-top: 1rem; border: 1px solid var(--border); border-radius: 8px; padding: 0.5rem 0.9rem; }
  .docs-menu summary { cursor: pointer; font-weight: 600; }
  .docs main { padding-top: 1.25rem; }
}
`;

const written = new Map();
function write(file, text) {
  const path = join(site, 'projects', 'hino', file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  written.set(path, text);
}

write('docs.css', STYLE);
write('index.html', landing());
write('docs/index.html', docsPage('README'));
for (const { name } of pages) write(`docs/${name}/index.html`, docsPage(name));

for (const { name } of pages) {
  if (name === 'changelog') continue;
  const markdown = read(`docs/${name}.md`);
  for (const [, file] of markdown.matchAll(/\]\(\.\.\/(examples\/[\w-]+\/[\w.-]+\.jsonc?)\)/g)) {
    write(file, read(file));
  }
  for (const [, file] of markdown.matchAll(/!\[[^\]]*\]\(([\w-]+\/[\w-]+\.svg)\)/g)) {
    write(`docs/${file}`, read(`docs/${file}`));
  }
}

// The markdown of each page, next to its folder, and llms.txt and llms-full.txt for AI assistants.
const SITE_DOCS = `${ORIGIN}projects/hino/docs/`;
const SITE_EXAMPLES = `${ORIGIN}projects/hino/examples/`;
const markdownOf = (name) =>
  name === 'changelog'
    ? changelogMarkdown()
    : read(`docs/${name}.md`)
        .replace(
          /\]\(\.\.\/examples\/([\w-]+)\/(?:app(?:\.test)?\.ts|README\.md)\)/g,
          `](${SITE_EXAMPLES}$1.md)`,
        )
        .replace(/\]\(\.\.\/examples\/([\w-]+\/[\w.-]+\.jsonc?)\)/g, `](${SITE_EXAMPLES}$1)`);
// A link to the index of the examples stays relative: docs/ and examples/ are side by side on the site too.
write('docs/README.md', markdownOf('README'));
for (const { name } of pages) write(`docs/${name}.md`, markdownOf(name));

// The examples: each as one markdown page with its files, and their index by task.
for (const example of examples()) write(`examples/${example.name}.md`, exampleMarkdown(example));
write(
  'examples/README.md',
  read('examples/README.md')
    .replace(/\]\(([\w-]+)\/(?:app(?:\.test)?\.ts|README\.md)\)/g, ']($1.md)')
    .replace(/\]\(\.\.\/docs\/([\w-]+\.md)\)/g, `](${SITE_DOCS}$1)`),
);

const changelogEntry = { ...changelog, blurb: 'What changed in each release, newest first.' };
write(
  'llms.txt',
  llmsTxt({
    guide: (name) => `${SITE_DOCS}${name}.md`,
    example: (name) => `${SITE_EXAMPLES}${name}.md`,
    examplesIndex: `${SITE_EXAMPLES}README.md`,
    markdownOf,
    extra: [changelogEntry],
  }),
);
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
    .join('');
write(
  'llms-full.txt',
  llmsFull({
    guideText: (name) => absolute(markdownOf(name), name).replace(/^(# .+)\n/, `$1\n\nURL: ${SITE_DOCS}${name}.md\n`),
    extra: [changelog],
  }),
);

// Every link and image that stays on the site must lead somewhere.
const broken = [];
for (const [file, text] of written) {
  if (!file.endsWith('.html')) continue;
  const markup = text.replace(/<pre[\s\S]*?<\/pre>/g, '');
  for (const [, target] of markup.matchAll(/(?:href|src)="([^"]*)"/g)) {
    if (/^([a-z]+:|\/\/)/.test(target)) continue;
    const [path, hash] = target.split('#');
    let found = path ? resolve(dirname(file), path.split('?')[0]) : file;
    if (path.endsWith('/') || path === '' || path === '.') found = path ? join(found, 'index.html') : found;
    if (!existsSync(found)) broken.push(`${file}: ${target}`);
    else if (hash && !readFileSync(found, 'utf8').includes(`id="${hash}"`)) {
      broken.push(`${file}: no #${hash} in ${target}`);
    }
  }
}
// The links in the markdown copies and the llms files: a relative .md link or a link into this
// section of the site must lead to a file that was written.
for (const [file, text] of written) {
  if (!/\.(md|txt)$/.test(file)) continue;
  const prose = text.replace(/^```[\s\S]*?^```/gm, '');
  for (const match of prose.matchAll(/\]\(([^)\s]+)\)|^URL: (\S+)$/gm)) {
    const target = match[1] ?? match[2];
    const [url, hash] = target.split('#');
    const local = url.startsWith(`${ORIGIN}projects/hino/`)
      ? join(site, url.slice(ORIGIN.length), url.endsWith('/') ? 'index.html' : '')
      : /^[\w-]+\.md$/.test(url)
        ? join(dirname(file), url)
        : null;
    if (local && !written.has(local)) broken.push(`${file}: ${target}`);
    else if (local && hash && local.endsWith('.html') && !written.get(local).includes(`id="${hash}"`)) {
      broken.push(`${file}: no #${hash} in ${target}`);
    }
  }
}
if (broken.length) throw new Error(`broken links:\n${broken.join('\n')}`);
const sitemap = existsSync(join(site, 'sitemap.xml')) ? readFileSync(join(site, 'sitemap.xml'), 'utf8') : '';
const unlisted = [...written.keys()]
  .filter((file) => file.endsWith('index.html'))
  .map((file) => `${ORIGIN}${relative(site, dirname(file)).replaceAll('\\', '/')}/`)
  .filter((url) => sitemap && !sitemap.includes(`<loc>${url}</loc>`));
if (unlisted.length) console.warn(`not in sitemap.xml of the site:\n${unlisted.join('\n')}`);
if (!existsSync(join(site, '.nojekyll'))) {
  console.warn('add an empty .nojekyll to the site root, or GitHub Pages renders the .md copies and llms.txt links 404');
}
console.log(`${written.size} files in ${join(site, 'projects', 'hino')}, no broken links`);

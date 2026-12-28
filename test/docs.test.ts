// The guides and the examples are what a coding agent copies, so they are checked like code:
// no example is left out of an index, no link leads nowhere, and the guides' code compiles.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file: string) => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')
const run = (script: string, ...args: string[]) => {
  const result = spawnSync(process.execPath, [join(root, script), ...args], { cwd: root, encoding: 'utf8' })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

const examples = readdirSync(join(root, 'examples'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
const guides = readdirSync(join(root, 'docs'))
  .filter((file) => file.endsWith('.md') && file !== 'README.md')
  .map((file) => file.slice(0, -3))

test('every example has the three files and imports hino the way an application does', () => {
  for (const name of examples) {
    for (const file of ['app.ts', 'main.ts', 'app.test.ts']) {
      expect(existsSync(join(root, 'examples', name, file)), `examples/${name}/${file}`).toBe(true)
      expect(read(`examples/${name}/${file}`), `examples/${name}/${file}`).not.toMatch(/from '[./]*\/src\//)
    }
    expect(read(`examples/${name}/app.ts`), `examples/${name}/app.ts has a header`).toMatch(/^\/\*\*\n \* /)
  }
})

test('every example is in examples/README.md and in docs/llms.txt', () => {
  const index = read('examples/README.md')
  const llms = read('docs/llms.txt')
  for (const name of examples) {
    expect(index, `examples/README.md links ${name}`).toMatch(
      new RegExp(`\\]\\(${name}/app(\\.test)?\\.ts\\)`),
    )
    expect(index, `examples/README.md lists the folder ${name}`).toContain(`\`${name}\``)
    expect(llms, `docs/llms.txt links ${name}`).toContain(`](../examples/${name}/app.ts)`)
  }
})

test('every guide is in docs/README.md and in docs/llms.txt', () => {
  const index = read('docs/README.md')
  const llms = read('docs/llms.txt')
  for (const name of guides) {
    expect(index, `docs/README.md links ${name}.md`).toContain(`](${name}.md)`)
    expect(llms, `docs/llms.txt links ${name}.md`).toContain(`](${name}.md)`)
  }
})

test('docs/README.md lists every guide once', () => {
  const listed = [...read('docs/README.md').matchAll(/^- \[.+?\]\(([\w-]+)\.md\): ./gm)].map(
    (match) => match[1],
  )
  expect(listed.toSorted()).toEqual(guides.toSorted())
})

test('docs/llms.txt is what scripts/llms.mjs writes', () => {
  expect(run('scripts/llms.mjs', '--check')).toEqual({ status: 0, output: '' })
})

/** The ids that GitHub gives headings. */
const anchors = (markdown: string) => {
  const seen = new Map<string, number>()
  return markdown
    .replace(/^```[\s\S]*?^```/gm, '')
    .split('\n')
    .filter((line) => /^#{1,6} /.test(line))
    .map((line) => {
      const id = line
        .replace(/^#+ /, '')
        .toLowerCase()
        .replace(/[^\w\- ]/g, '')
        .replaceAll(' ', '-')
      const count = seen.get(id) ?? 0
      seen.set(id, count + 1)
      return count ? `${id}-${count}` : id
    })
}

test('every relative link in the guides, the indexes and the README leads to a file', () => {
  const pages = [
    'README.md',
    'examples/README.md',
    'docs/llms.txt',
    ...examples.map((name) => `examples/${name}/README.md`).filter((file) => existsSync(join(root, file))),
    ...readdirSync(join(root, 'docs'))
      .filter((file) => file.endsWith('.md'))
      .map((file) => `docs/${file}`),
  ]
  const broken: string[] = []
  for (const page of pages) {
    const prose = read(page).replace(/^```[\s\S]*?^```/gm, '')
    for (const [, target] of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (!target || /^[a-z]+:/i.test(target)) continue
      const [path, hash] = target.split('#')
      const file = path ? join(dirname(join(root, page)), path) : join(root, page)
      if (!existsSync(file)) broken.push(`${page}: ${target}`)
      else if (hash && file.endsWith('.md') && !anchors(readFileSync(file, 'utf8')).includes(hash)) {
        broken.push(`${page}: no #${hash} in ${path || page}`)
      }
    }
  }
  expect(broken).toEqual([])
})

test("the guides' TypeScript blocks compile", { timeout: 300_000 }, () => {
  const { status, output } = run('scripts/check-guides.mjs')
  expect(output).toMatch(/^check-guides: \d+ blocks compile/)
  expect(status).toBe(0)
})

test('a guide cannot import a module that hinojs or hono does not have', { timeout: 300_000 }, () => {
  const folder = `.tmp/broken-guide-${process.pid}`
  const page = `${folder}/guide.md`
  mkdirSync(join(root, folder), { recursive: true })
  try {
    for (const module of ['hinojs/does-not-exist', 'hono/does-not-exist']) {
      writeFileSync(join(root, page), `\`\`\`ts\nimport { nothing } from '${module}'\nnothing()\n\`\`\`\n`)
      const { status, output } = run('scripts/check-guides.mjs', page)
      expect(output).toContain(`${page}:2  TS2307: Cannot find module '${module}'`)
      expect(status).toBe(1)
    }
  } finally {
    rmSync(join(root, folder), { recursive: true, force: true })
  }
})

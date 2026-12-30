// Checks what `pnpm pack` would put in the two packages, without writing them:
//   - every file that `exports` in package.json names is there,
//   - so is what the README and the agents' guide point at,
//   - and nothing of the repository that is not for a user: sources, tests, secrets,
//   - and `create-hinojs` has its program and every file of its template.
// Run with `pnpm check:pack`. It builds first, as packing does.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const starter = join(root, 'packages/create-hinojs')

/** The paths that the package in `cwd` would be packed with. */
function packed(cwd) {
  // pnpm is a .cmd file on Windows, which only a shell runs.
  const result = spawnSync('pnpm pack --dry-run --json', { cwd, encoding: 'utf8', shell: true })
  if (result.status !== 0) {
    console.error(`${result.stdout}${result.stderr}`)
    console.error(`check-pack: pnpm pack --dry-run failed in ${cwd}.`)
    process.exit(1)
  }
  // The build's own lines come first; the report is the JSON object at the end.
  const output = `\n${result.stdout}`
  const report = JSON.parse(output.slice(output.lastIndexOf('\n{') + 1))
  return new Set(report.files.map((file) => file.path.replaceAll('\\', '/')))
}

const files = packed(root)
const starterFiles = packed(starter)

const exported = Object.values(manifest.exports).flatMap((target) =>
  typeof target === 'string' ? [target] : Object.values(target),
)
const needed = [
  ...exported.map((path) => path.replace(/^\.\//, '')),
  'package.json',
  'README.md',
  'LICENSE',
  // The README shows it, and npm shows the README.
  'docs/banner.png',
  'docs/llms.txt',
  'docs/llms-full.txt',
  'docs/for-agents.md',
  'examples/basic-api/app.ts',
]
const template = readdirSync(join(starter, 'template'), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(starter, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
  .filter((path) => !path.includes('/node_modules/'))
const missing = [
  ...needed.filter((path) => !files.has(path)),
  ...['index.js', 'package.json', 'README.md', ...template]
    .filter((path) => !starterFiles.has(path))
    .map((path) => `create-hinojs: ${path}`),
]

const unwanted = [
  ...[...files].filter(
    (path) =>
      /^(src|test|scripts|bench|eval|packages|coverage|node_modules|\.github|\.tmp)\//.test(path) ||
      /(^|\/)\.env/.test(path) ||
      /\.tsbuildinfo$/.test(path) ||
      /^examples\/prisma\/generated\//.test(path) ||
      /\.test\.(js|d\.ts)$/.test(path.replace(/^examples\//, 'kept/')),
  ),
  ...[...starterFiles]
    .filter((path) => /(^|\/)(node_modules|dist)\/|(^|\/)\.env/.test(path))
    .map((path) => `create-hinojs: ${path}`),
]

if (missing.length || unwanted.length) {
  if (missing.length) console.error(`check-pack: not in the package:\n  ${missing.join('\n  ')}`)
  if (unwanted.length)
    console.error(`check-pack: in the package, and not for it:\n  ${unwanted.join('\n  ')}`)
  console.error('Change `files` in package.json, or this list.')
  process.exit(1)
}
console.log(`check-pack: ${files.size} files, with all ${exported.length} files that \`exports\` names.`)
console.log(`check-pack: create-hinojs has ${starterFiles.size} files, with its whole template.`)

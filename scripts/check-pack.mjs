// Checks what `pnpm pack` would put in the package, without writing it:
//   - every file that `exports` in package.json names is there,
//   - so is what the README and the agents' guide point at,
//   - and nothing of the repository that is not for a user: sources, tests, secrets.
// Run with `pnpm check:pack`. It builds first, as packing does.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

// pnpm is a .cmd file on Windows, which only a shell runs.
const packed = spawnSync('pnpm pack --dry-run --json', { cwd: root, encoding: 'utf8', shell: true })
if (packed.status !== 0) {
  console.error(`${packed.stdout}${packed.stderr}`)
  console.error('check-pack: pnpm pack --dry-run failed.')
  process.exit(1)
}
// The build's own lines come first; the report is the JSON object at the end.
const report = JSON.parse(packed.stdout.slice(packed.stdout.indexOf('\n{') + 1))
const files = new Set(report.files.map((file) => file.path.replaceAll('\\', '/')))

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
const missing = needed.filter((path) => !files.has(path))

const unwanted = [...files].filter(
  (path) =>
    /^(src|test|scripts|bench|eval|packages|coverage|node_modules|\.github|\.tmp)\//.test(path) ||
    /(^|\/)\.env/.test(path) ||
    /\.tsbuildinfo$/.test(path) ||
    /\.test\.(js|d\.ts)$/.test(path.replace(/^examples\//, 'kept/')),
)

if (missing.length || unwanted.length) {
  if (missing.length) console.error(`check-pack: not in the package:\n  ${missing.join('\n  ')}`)
  if (unwanted.length)
    console.error(`check-pack: in the package, and not for it:\n  ${unwanted.join('\n  ')}`)
  console.error('Change `files` in package.json, or this list.')
  process.exit(1)
}
console.log(`check-pack: ${files.size} files, with all ${exported.length} files that \`exports\` names.`)

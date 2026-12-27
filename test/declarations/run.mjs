// Builds a small application against the built library with `declaration: true`. What a factory returns
// and an application exports has a type that TypeScript writes out, so every type in it needs a name that
// an entry of package.json exports (TS2883).
// Usage: node test/declarations/run.mjs, after `pnpm build`
import { execFileSync } from 'node:child_process'
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const app = join(root, '.tmp', 'declarations')
const installed = join(app, 'node_modules', 'hinojs')

rmSync(app, { recursive: true, force: true })
cpSync(join(here, 'app'), app, { recursive: true })
writeFileSync(join(app, 'package.json'), '{ "name": "app", "private": true, "type": "module" }\n')
// The application has no `paths`: `hinojs` is resolved by the `exports` of the installed package, which is
// a copy, not a link: TypeScript follows a link to the sources, and can name any type there by its path.
// The dependencies are found in node_modules of the repository, above.
cpSync(join(root, 'package.json'), join(installed, 'package.json'))
cpSync(join(root, 'dist'), join(installed, 'dist'), { recursive: true })

const tsc = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc')
const shared = JSON.parse(readFileSync(join(app, 'tsconfig.json'), 'utf8'))

// Each file is a program of its own. In one program, TypeScript can name a type by what another file
// imports, and `hinojs/drizzle` would hide what `hinojs/drizzle/sqlite` does not export.
let failed = false
for (const file of readdirSync(app).filter((name) => name.endsWith('.ts'))) {
  const config = `tsconfig.${file.slice(0, -3)}.json`
  writeFileSync(join(app, config), JSON.stringify({ ...shared, include: undefined, files: [file] }))
  try {
    execFileSync(tsc, ['-p', config], {
      cwd: app,
      encoding: 'utf8',
      stdio: 'pipe',
      shell: process.platform === 'win32',
    })
    console.log(`${file.padEnd(16)} ok`)
  } catch (error) {
    failed = true
    console.log(
      `${file.padEnd(16)} FAILED\n${`${error.stdout ?? ''}${error.stderr ?? ''}`.trim() || error.message}`,
    )
  }
}
process.exit(failed ? 1 : 0)

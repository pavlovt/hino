// Compiles and runs the same decorated fixture under each supported tool.
// Usage: node test/toolchains/run.mjs
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const out = join(root, '.tmp', 'toolchains')
const bin = (name) => join(root, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name)
const run = (cmd, args) =>
  execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: 'pipe', shell: process.platform === 'win32' })

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const tools = {
  tsc() {
    const dir = join(out, 'tsc')
    run(bin('tsc'), ['-p', 'test/toolchains/tsconfig.json'])
    return run('node', [join(dir, 'main.js')])
  },
  esbuild() {
    const file = join(out, 'esbuild', 'main.mjs')
    run(bin('esbuild'), [
      'test/toolchains/main.ts',
      '--bundle',
      '--format=esm',
      '--platform=node',
      '--target=es2022',
      `--outfile=${file}`,
    ])
    return run('node', [file])
  },
  tsx() {
    return run(bin('tsx'), ['test/toolchains/main.ts'])
  },
  async swc() {
    const swc = await import('@swc/core')
    const dir = join(out, 'swc')
    mkdirSync(dir, { recursive: true })
    for (const name of ['fixture', 'main']) {
      const { code } = swc.transformSync(readFileSync(join(here, `${name}.ts`), 'utf8'), {
        filename: `${name}.ts`,
        jsc: {
          target: 'es2022',
          parser: { syntax: 'typescript', decorators: true },
          transform: { decoratorVersion: '2023-11' },
        },
        module: { type: 'es6' },
      })
      writeFileSync(join(dir, `${name}.js`), code)
    }
    return run('node', [join(dir, 'main.js')])
  },
  vitest() {
    run(bin('vitest'), ['run', 'test/toolchains/fixture.test.ts'])
    return 'ok'
  },
}

let failed = false
for (const [name, tool] of Object.entries(tools)) {
  try {
    const output = String(await tool()).trim()
    console.log(`${name.padEnd(8)} ${output.endsWith('ok') ? 'ok' : `unexpected: ${output}`}`)
    if (!output.endsWith('ok')) failed = true
  } catch (error) {
    failed = true
    const detail = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim() || error.message
    console.log(
      `${name.padEnd(8)} FAILED\n${detail
        .split('\n')
        .slice(0, 12)
        .map((l) => `    ${l}`)
        .join('\n')}`,
    )
  }
}
process.exit(failed ? 1 : 0)

// `pnpm bench:orders`: compiles the package and the benchmark, and runs it with plain Node.
import { spawn, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const tsc = join(root, 'node_modules/typescript/bin/tsc')
for (const project of ['tsconfig.build.json', 'bench/orders/tsconfig.json']) {
  const built = spawnSync(process.execPath, [tsc, '-p', join(root, project)], { cwd: root, stdio: 'inherit' })
  if (built.status !== 0) process.exit(1)
}

const run = join(root, '.tmp/bench/bench/orders/run.js')
const child = spawn(process.execPath, [run, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' })
// Ctrl+C reaches the child too, which stops its servers first.
process.on('SIGINT', () => {})
child.on('exit', (code) => process.exit(code ?? 1))

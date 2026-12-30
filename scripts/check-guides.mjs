// Type-checks the TypeScript blocks of the README and the guides, so that a guide cannot show
// code that Hino no longer accepts. Run with `pnpm check:guides`. Paths of pages as arguments,
// from the root of the repository, check those instead of all of them.
//
// A block is a fragment: it leaves out imports and uses classes of an imaginary application.
// So each block becomes a file of its own, and two things are done for it:
//   - A name the block uses and Hino, Hono or zod exports is imported for it.
//   - A name nobody exports (UserService, CreateUser, db) is taken as the application's own
//     and is not an error.
// Everything else the compiler reports is an error: an export that does not exist, an option
// with another name, a handler that disagrees with its schemas.
//
// A block that shows Nest code or a mistake is fenced as ```ts no-check and is skipped.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
// A folder of this run's own: two runs at once (a test run and `pnpm check:guides`) would
// otherwise remove each other's files. Same depth as before, for the `../../` paths below.
const out = join(root, `.tmp/guides-${process.pid}`)

/**
 * Where a name that a block does not import is looked for, in this order. From Hono and zod only
 * the names in `only`: both export short words (`Env`, `email`, `file`) that a block also uses
 * for things of its own. `except` is for the same reason: a guide's `connect()` opens its database,
 * and its `timeout()` is Hono's middleware.
 */
const MODULES = [
  { from: 'hinojs' },
  { from: 'hinojs/node' },
  { from: 'hinojs/testing', except: ['connect'] },
  { from: 'hinojs/tasks' },
  { from: 'hinojs/schedule' },
  { from: 'hinojs/events' },
  { from: 'hinojs/queue' },
  { from: 'hinojs/queue/bullmq' },
  { from: 'hinojs/openapi' },
  { from: 'hinojs/rate-limit' },
  { from: 'hinojs/cache' },
  { from: 'hinojs/lock' },
  { from: 'hinojs/resilience', except: ['timeout'] },
  { from: 'hinojs/loader' },
  { from: 'hinojs/idempotency' },
  { from: 'hinojs/upload' },
  { from: 'hinojs/outbox' },
  { from: 'hinojs/storage' },
  { from: 'hinojs/storage/s3' },
  { from: 'hinojs/webhooks' },
  { from: 'hinojs/ws' },
  { from: 'hinojs/mail' },
  { from: 'hinojs/mail/smtp' },
  { from: 'hinojs/i18n' },
  { from: 'hinojs/graphql' },
  { from: 'hinojs/otel' },
  { from: 'hinojs/client' },
  { from: 'hinojs/client/manifest' },
  { from: 'hinojs/drizzle' },
  { from: 'hinojs/drizzle/zod' },
  { from: 'hinojs/drizzle/factory' },
  { from: 'hinojs/drizzle/sqlite' },
  { from: 'hinojs/drizzle/node-sqlite' },
  { from: 'hinojs/postgres' },
  { from: 'hinojs/auth' },
  { from: 'hinojs/auth/jwt' },
  { from: 'hinojs/better-auth' },
  { from: 'hinojs/brace-auth' },
  { from: 'hinojs/braceml' },
  { from: 'hinojs/mcp' },
  { from: 'hinojs/vite' },
  { from: 'hinojs/cloudflare' },
  { from: 'hinojs/cloudflare/objects' },
  { from: 'hono', only: ['Context', 'Hono', 'MiddlewareHandler', 'Next'] },
  { from: 'zod', only: ['z'] },
]
/** Names a guide uses without declaring them, and what they are. */
const AMBIENT = {
  app: "declare const app: import('hinojs').App",
  // The guide on permissions defines it in its first block, and its rules get their types from it.
  decide:
    "declare const decide: ReturnType<typeof import('hinojs/auth').definePermissions<{ order: { actions: 'read' | 'update' | 'refund'; subject: { owner: any } }; report: { actions: 'read' } }>>['decide']",
  // What an application's `defineDatabase()` returns, over the tables of the tests: a class
  // that extends it has its methods, with their types.
  Repository: "import { Repository } from '../../test/drizzle/fixture.js'",
}
/** The first module from `start` on that may export `name`, or -1. */
const moduleFor = (name, start) =>
  MODULES.findIndex(
    ({ only, except }, i) => i >= start && (!only || only.includes(name)) && !except?.includes(name),
  )

const named = process.argv.slice(2).filter((argument) => !argument.startsWith('--'))
const pages = named.length
  ? named
  : [
      'README.md',
      ...readdirSync(join(root, 'docs'))
        .filter((name) => name.endsWith('.md'))
        .map((name) => `docs/${name}`),
    ]

const blocks = []
let skipped = 0
for (const page of pages) {
  const text = readFileSync(join(root, page), 'utf8').replace(/\r\n/g, '\n')
  for (const match of text.matchAll(/^( *)```(\w+)([^\n]*)\n([\s\S]*?)^\1```$/gm)) {
    const [, indent, language, info, code] = match
    if (language !== 'ts') continue
    if (/\bno-check\b/.test(info)) {
      skipped++
      continue
    }
    const line = text.slice(0, match.index).split('\n').length
    blocks.push({
      page,
      line,
      file: `${page.replace(/[/.]/g, '-')}-${line}.ts`,
      code: code.replace(new RegExp(`^${indent}`, 'gm'), ''),
      imports: new Map(), // name -> { module: index in MODULES, type: boolean }
      own: new Set(),
      member: false, // the block is the inside of a class: routes without their controller
    })
  }
}

const importLine = (name, { module, type }) =>
  AMBIENT[name] ?? `import { ${type ? 'type ' : ''}${name} } from '${MODULES[module].from}'`
const source = (block) =>
  `${[...block.imports].map(([name, found]) => `${importLine(name, found)}\n`).join('')}${
    block.member ? `class Fragment {\n${block.code}}` : block.code
  }\nexport {}\n`

const remove = () => rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
remove()
mkdirSync(out, { recursive: true })
process.on('exit', () => {
  try {
    remove()
  } catch {
    // Left in .tmp, which git ignores.
  }
})
// The bindings that the guide on Cloudflare takes from `env`, and the types of `cloudflare:workers`.
writeFileSync(
  join(out, 'env.d.ts'),
  `declare namespace Cloudflare {
  interface Env {
    GREETING: string
    HINO: import('hinojs/cloudflare').DurableStoreNamespace
    SOCKETS: import('hinojs/cloudflare').SocketObjectNamespace
    EMAILS: import('hinojs/cloudflare').QueueBinding
    FAILED: import('hinojs/cloudflare').QueueBinding
    FILES: import('hinojs/cloudflare').R2BucketBinding
    HYPERDRIVE: { readonly connectionString: string }
    DB: any
    R2_KEY_ID: string
    R2_SECRET: string
  }
}
// What Hino's own declaration of the module leaves out.
declare module 'cloudflare:workers' {
  export function waitUntil(promise: Promise<unknown>): void
}
`,
)
writeFileSync(
  join(out, 'tsconfig.json'),
  JSON.stringify(
    { extends: '../../tsconfig.json', include: ['./*.ts', '../../src/cloudflare/workers.d.ts'] },
    null,
    2,
  ),
)

/** Runs the compiler over every block and returns its diagnostics, grouped by block. */
function compile() {
  for (const block of blocks) writeFileSync(join(out, block.file), source(block))
  const tsc = join(root, 'node_modules/typescript/bin/tsc')
  const result = spawnSync(process.execPath, [tsc, '-p', join(out, 'tsconfig.json'), '--pretty', 'false'], {
    cwd: root,
    encoding: 'utf8',
  })
  const found = new Map(blocks.map((block) => [block.file, []]))
  const lines = `${result.stdout}${result.stderr}`.split(/\r?\n/)
  let unread = ''
  for (const line of lines) {
    const match = /^(?:.*[\\/])?([^\\/]+\.ts)\((\d+),(\d+)\): error TS(\d+): (.*)$/.exec(line)
    if (match && found.has(match[1])) {
      found.get(match[1]).push({ line: Number(match[2]), code: Number(match[4]), message: match[5] })
    } else if (/error TS\d+/.test(line)) unread += `${line}\n`
  }
  if (unread) throw new Error(`check-guides: the compiler reported something outside the blocks:\n${unread}`)
  if (result.status !== 0 && ![...found.values()].some((list) => list.length)) {
    throw new Error(`check-guides: tsc failed:\n${result.stdout}${result.stderr}`)
  }
  return found
}

const NO_NAME = new Set([2304, 2552, 2503]) // Cannot find name, ... did you mean, Cannot find namespace
// 2459 and 2460: the module has the name for itself, and does not export it.
const NO_EXPORT = new Set([2305, 2459, 2460, 2614, 2724]) // the module has no such export
const SYNTAX = new Set([1003, 1005, 1068, 1109, 1128, 1146, 1434]) // what the parser says about a fragment
const TYPE_ONLY = 1484 // a type imported without `type`, under verbatimModuleSyntax

let errors = []
// A pass tries one module more for a name, so the last of the list needs a pass for each before it.
for (let pass = 0; pass < MODULES.length + 10; pass++) {
  const found = compile()
  let changed = false
  errors = []
  for (const block of blocks) {
    const names = [...block.imports.keys()]
    const added = names.length + (block.member ? 1 : 0)
    const list = found.get(block.file)
    // Syntax errors: the block may be class members alone. Try it once inside a class.
    if (!block.member && list.some(({ code }) => SYNTAX.has(code))) {
      block.member = true
      changed = true
      continue
    }
    for (const { line, code, message } of list) {
      if (line <= names.length) {
        // A diagnostic on an import this script wrote: try the next module, or mark it a type.
        const name = names[line - 1]
        const current = block.imports.get(name)
        if (!current) continue
        const next = NO_EXPORT.has(code) ? moduleFor(name, current.module + 1) : -1
        if (code === TYPE_ONLY) current.type = true
        else if (next !== -1) current.module = next
        else {
          block.imports.delete(name)
          block.own.add(name)
        }
        changed = true
        continue
      }
      if (NO_NAME.has(code)) {
        const name = /^Cannot find (?:name|namespace) '([^']+)'/.exec(message)?.[1]
        if (name && !block.own.has(name) && !block.imports.has(name)) {
          block.imports.set(name, { module: 0, type: false })
          changed = true
        }
        continue
      }
      // A value the block passes without saying where it comes from: `createApp({ controllers })`.
      if (code === 18004) continue
      // "Is of type unknown": what `inject()` returns for a class of the imaginary application,
      // and what a listener receives for an event of it.
      if ((code === 2571 || code === 18046) && block.own.size) continue
      // A file of the imaginary application, or a package this repository does not install.
      // Hino's and Hono's own modules must exist.
      if (code === 2307 && !/Cannot find module '(?:hinojs|hono)[/']/.test(message)) continue
      errors.push(`${block.page}:${block.line + line - added}  TS${code}: ${message}`)
    }
  }
  if (!changed) break
}

if (process.argv.includes('--imports')) {
  for (const block of blocks) {
    console.log(
      `${block.page}:${block.line}  imports ${[...block.imports.keys()].join(', ') || '-'}  own ${[...block.own].join(', ') || '-'}`,
    )
  }
}
if (errors.length) {
  console.error(errors.join('\n'))
  console.error(`\ncheck-guides: ${errors.length} error(s) in the guides' TypeScript blocks.`)
  console.error('Fix the block, or fence it as ```ts no-check if it shows Nest code or a mistake.')
  process.exit(1)
}
console.log(`check-guides: ${blocks.length} blocks compile, ${skipped} skipped (no-check).`)

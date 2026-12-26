// `pnpm bench:frameworks --report`: the tables and the charts of docs/benchmarks.md, from the JSON of a run.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { describe, root } from '../contract/variants.js'
import { kindsOf, type Measured } from '../load/plan.js'
import type { Group } from '../shared/run.js'
import { chart, type Panel } from './chart.js'
import { bestOf, type Cell, difference, number, type Result, Results, spread } from './data.js'

const { values: options } = parseArgs({
  options: {
    report: { type: 'boolean' },
    name: { type: 'string', default: 'final' },
    /** Into the folder of the results, whatever the result is worth. */
    draft: { type: 'boolean', default: false },
  },
})

const results = join(root, 'bench/results/frameworks')
const result: Result = JSON.parse(readFileSync(join(results, `${options.name}.json`), 'utf8'))
if (result.doubts.length > 0 && !options.draft) {
  throw new Error(`Not a result for the documentation: ${result.doubts.join(', ')}. See it with --draft.`)
}
const of = new Results(result)
const { variants } = result

const REQUESTS: Record<string, string> = {
  text: 'Text',
  json: 'Small JSON',
  param: 'Path parameter',
  'last-route': 'Last of 200 routes',
  'not-found': 'Unknown route, 404',
  query: 'Query, validated',
  'body-small': 'Small JSON body',
  'body-large': '100 KB JSON body',
  'body-invalid': 'Invalid body, 400',
  rows: '1,000 rows as JSON',
  stream: '1 MB as a stream',
  middleware: 'Five middleware',
  guard: 'Guard with a JWT',
  error: 'Error thrown, 500',
  row: 'A row by its key',
  page: 'A page with filters',
  order: 'An order with its lines',
  'five-queries': 'Five queries',
  insert: 'An insert',
  transaction: 'A transaction',
  upload: '10 MB, in memory',
  'upload-stream': '10 MB, as it comes',
  mixed: 'Mixed, 80% reads',
}
const TOPICS: Record<string, { title: string; requests: string[] }> = {
  plain: { title: 'No I/O', requests: ['text', 'json', 'param', 'last-route', 'not-found'] },
  input: { title: 'Input', requests: ['query', 'body-small', 'body-large', 'body-invalid'] },
  output: { title: 'Output', requests: ['rows', 'stream'] },
  around: { title: 'Around the handler', requests: ['middleware', 'guard', 'error'] },
  database: {
    title: 'Database',
    requests: ['row', 'page', 'order', 'five-queries', 'insert', 'transaction', 'mixed'],
  },
  files: { title: 'Uploads', requests: ['upload', 'upload-stream'] },
}
const ALL = Object.values(TOPICS).flatMap(({ requests }) => requests)
const kindOf = (request: string) => (TOPICS.files!.requests.includes(request) ? 'upload' : 'throughput-64')

const main = of.variants('main')
/** The framework's own recommendation, or the only one. For tables with room for one of each. */
const isMain = (name: string) => main.includes(name)
const nameOf = (variant: string) => `${variants[variant]!.short}${variants[variant]!.recommended ? ' *' : ''}`

const table = (head: string[], rows: string[][]) =>
  [head, head.map((_, index) => (index ? '--:' : '---')), ...rows]
    .map((row) => `| ${row.join(' | ')} |`)
    .join('\n')
const shown = (cell: Cell | undefined, best: boolean) => {
  if (!cell) return '–'
  const text = number(cell.value)
  return `${best ? `**${text}**` : text} ±${Math.ceil(spread(cell))}%`
}

/** Requests down, variants across. The best is bold, and so is what cannot be told from it. */
function compare(
  names: string[],
  rows: Array<{ title: string; cells: Array<Cell | undefined>; better: 'more' | 'less' }>,
): string {
  const filled = rows.filter(({ cells }) => cells.some(Boolean))
  if (filled.length === 0) return '_Not measured._'
  return table(
    ['', ...names.map(nameOf)],
    filled.map(({ title, cells, better }) => {
      const best = bestOf(cells, better)
      return [title, ...cells.map((cell, index) => shown(cell, best[index]!))]
    }),
  )
}
const throughput = (group: string, names: string[], requests = ALL) =>
  compare(
    names,
    requests.map((request) => ({
      title: REQUESTS[request]!,
      better: 'more',
      cells: names.map((variant) => of.cell({ group, request, variant, kind: kindOf(request) }, 'rps')),
    })),
  )
const notes = (names: string[], requests = ALL, group: Group = 'equal') => {
  const lines = names.flatMap((name) =>
    (variants[name]!.notes ?? [])
      .filter((note) => !note.groups || note.groups.includes(group))
      .filter((note) => !note.requests || note.requests.some((request) => requests.includes(request)))
      .map((note) => {
        const where = note.requests
          ?.filter((request) => requests.includes(request))
          .flatMap((name) => REQUESTS[name] ?? [])
        return `- **${variants[name]!.label}**${where?.length ? ` (${where.join(', ')})` : ''}: ${note.text}`
      }),
  )
  return lines.join('\n')
}

/** A table with what has to be known about it. */
const noted = (text: string, names: string[], requests = ALL, group: Group = 'equal') =>
  `${text}\n\n${notes(names, requests, group)}`.trim()

const tables: Record<string, string> = {}
const charts: Record<string, string> = {}

for (const [key, { title, requests }] of Object.entries(TOPICS)) {
  tables[`equal-${key}`] = noted(throughput('equal', main, requests), main, requests)
  const panels = requests
    .map((request): Panel => ({ title: REQUESTS[request]!, bars: barsOf('equal', request) }))
    .filter(({ bars }) => bars.some(({ cell }) => cell))
  if (panels.length > 0)
    charts[`equal-${key}`] = chart(`${title}: equal work`, 'Requests per second', 'more', panels)
}
function barsOf(group: string, request: string): Panel['bars'] {
  return main.map((variant) => ({
    label: nameOf(variant),
    strong: variant === 'hino',
    cell: of.cell({ group, request, variant, kind: kindOf(request) }, 'rps'),
  }))
}

const BARE = ALL.filter((request) =>
  main.some((variant) => of.cell({ group: 'bare', request, variant, kind: 'throughput-64' }, 'rps')),
)
tables.bare = noted(throughput('bare', main), main, BARE, 'bare')
charts.bare = chart(
  'The framework alone',
  'Requests per second',
  'more',
  ALL.map((request): Panel => ({ title: REQUESTS[request]!, bars: barsOf('bare', request) })).filter(
    ({ bars }) => bars.some(({ cell }) => cell),
  ),
)

const usual = of.variants('usual')
if (usual.length > 0) {
  const names = [...usual, ...['hino', 'fastify', 'nest-node', 'nest-fastify', 'nest-express'].filter(isMain)]
  tables.usual = noted(throughput('equal', names), names)
}
const pairs: Array<[string, string[]]> = [
  ['hono-variants', ['hino', 'hono', 'hono-length', 'hono-fast']],
  ['express-etag', ['express', 'express-no-etag']],
]
for (const [key, all] of pairs) {
  const names = all.filter((name) => variants[name])
  const parts = names.filter((name) => variants[name]!.table === 'part')
  if (parts.length === 0) continue
  const measured = ALL.filter((request) =>
    parts.some((variant) => of.cell({ group: 'equal', request, variant, kind: kindOf(request) }, 'rps')),
  )
  tables[key] = noted(throughput('equal', names, measured), names, measured)
}

const MANY = ALL.filter((request) =>
  main.some((variant) => of.cell({ group: 'equal', request, variant, kind: 'throughput-256' }, 'rps')),
)
tables.connections = [1, 64, 256]
  .map((connections) => {
    const rows = MANY.map((request) => ({
      title: REQUESTS[request]!,
      better: 'more' as const,
      cells: main.map((variant) =>
        of.cell({ group: 'equal', request, variant, kind: `throughput-${connections}` }, 'rps'),
      ),
    }))
    return `**${connections} ${connections === 1 ? 'connection' : 'connections'}**\n\n${compare(main, rows)}`
  })
  .join('\n\n')
tables.connections = noted(tables.connections, main, MANY)

const rated = ALL.filter((request) => result.rates[request])
tables.latency = compare(
  main,
  rated.flatMap((request) =>
    ['p50', 'p95', 'p99'].map((percentile) => ({
      title: `${REQUESTS[request]}, ${number(result.rates[request]!.rate)}/s, ${percentile}`,
      better: 'less' as const,
      cells: main.map((variant) =>
        of.cell({ group: 'equal', request, variant, kind: 'latency' }, percentile),
      ),
    })),
  ),
)
tables.latency = noted(tables.latency, main, rated)
charts.latency = chart(
  'Latency at a rate that all of them hold: p99',
  'Milliseconds',
  'less',
  rated.map((request) => ({
    title: `${REQUESTS[request]}, ${number(result.rates[request]!.rate)} requests per second`,
    bars: main.map((variant) => ({
      label: nameOf(variant),
      strong: variant === 'hino',
      cell: of.cell({ group: 'equal', request, variant, kind: 'latency' }, 'p99'),
    })),
  })),
)

const cpu = (group: string, request: string, variant: string) =>
  of.cell({ group, request, variant, kind: kindOf(request) }, ({ cpu }) => cpu! * 1000)
const cpuRows = (group: string, names: string[]) =>
  ALL.map((request) => ({
    title: REQUESTS[request]!,
    better: 'less' as const,
    cells: names.map((variant) => cpu(group, request, variant)),
  }))
tables.cpu = noted(compare(main, cpuRows('equal', main)), main)

/** What Hino takes more than Hono, in microseconds of the processor. */
/** Whether `hono-fast` is measured with it. Where it is not, it is the same code as `hono`. */
const TOPIC_OF: Record<string, Measured['topic']> = {
  plain: 'no I/O',
  input: 'input',
  output: 'output',
  around: 'around the handler',
  database: 'database',
  files: 'files',
}
function fastHas(group: Group, request: string): boolean {
  const fast = describe('hono-fast')
  if (fast.groups && !fast.groups.includes(group)) return false
  const key = Object.keys(TOPICS).find((name) => TOPICS[name]!.requests.includes(request))!
  const topic = request === 'mixed' ? 'mixed' : TOPIC_OF[key]!
  return kindsOf(group, { name: request, topic }, { ...fast, without: [] }).length > 0
}

if (variants.hino && variants.hono) {
  const rows: string[][] = []
  for (const group of ['equal', 'bare'] as const) {
    for (const request of ALL) {
      const hino = cpu(group, request, 'hino')
      const plain = cpu(group, request, 'hono')
      const fast = fastHas(group, request) ? cpu(group, request, 'hono-fast') : plain
      if (!hino) continue
      const cell = (other: Cell | undefined) => {
        if (!other) return '–'
        const { value, tie } = difference(hino, other)
        return tie ? `tie (${number(value)})` : `${value > 0 ? '+' : ''}${number(value)}`
      }
      const where = group === 'bare' ? `${REQUESTS[request]}, framework alone` : REQUESTS[request]!
      rows.push([where, number(hino.value), cell(fast), cell(plain)])
    }
  }
  tables['hino-adds'] = noted(
    table(
      [
        'Microseconds of CPU for a request',
        'Hino',
        'more than the fastest Hono',
        'more than Hono as documented',
      ],
      rows,
    ),
    ['hino', 'hono'],
  )
}

const alone = (request: string, variant: string, value: Parameters<Results['cell']>[1]) =>
  of.cell({ group: 'equal', request, variant, kind: 'throughput-1' }, value)
const withDatabase = TOPICS.database!.requests.filter((request) =>
  main.some((variant) => alone(request, variant, 'rps')),
)
const one = (cell: Cell | undefined, unit = '') => (cell ? `${number(cell.value)}${unit}` : '–')
tables.database = table(
  ['Share of the time of a request in which it waits for the database', 'Statements', ...main.map(nameOf)],
  withDatabase.map((request) => [
    REQUESTS[request]!,
    String(
      Math.round(main.map((variant) => alone(request, variant, 'statements')).find(Boolean)?.value ?? 0),
    ),
    ...main.map((variant) =>
      one(
        alone(request, variant, ({ waited, mean }) => (100 * waited!) / mean!),
        '%',
      ),
    ),
  ]),
)

const MB = 1024 * 1024
const life = (group: string, variant: string, value: string, by = 1) =>
  of.cell({ group, request: 'process', variant, kind: 'process' }, (values) => values[value]! / by)
tables.process = compare(main, [
  ...[
    { title: 'Start to the first answer, ms', value: 'start', by: 1 },
    { title: 'Memory at rest, MB', value: 'rest', by: MB },
    { title: 'Memory under load, MB', value: 'peak', by: MB },
  ].flatMap(({ title, value, by }) =>
    ['equal', 'bare'].map((group) => ({
      title: group === 'bare' ? `${title}, framework alone` : title,
      better: 'less' as const,
      cells: main.map((variant) => life(group, variant, value, by)),
    })),
  ),
])
tables.size = noted(
  table(
    ['', 'node_modules, MB', 'Packages'],
    of
      .variants('main', 'usual')
      .map((name) => [
        variants[name]!.label,
        number(variants[name]!.size.bytes / MB),
        String(variants[name]!.size.packages),
      ]),
  ),
  main.filter((name) => name === 'fastify'),
  ['size'],
)
const events = (variant: string, value: string, by = 1) =>
  of.cell({ group: 'equal', request: 'events', variant, kind: 'events' }, (values) => values[value]! / by)
tables.events = compare(main, [
  {
    title: 'Until the last client has an event, ms',
    better: 'less',
    cells: main.map((name) => events(name, 'delivery')),
  },
  { title: 'CPU for one event to all, ms', better: 'less', cells: main.map((name) => events(name, 'cpu')) },
  {
    title: 'Memory for a client, KB',
    better: 'less',
    cells: main.map((name) => events(name, 'client', 1024)),
  },
])

const rounds = result.parts.filter(({ kind }) => kind !== 'profile').map((part) => part.rounds.length)
const discarded = result.parts.reduce((sum, part) => sum + part.discarded.length, 0)
const { cores, masks } = result.machine
tables.conditions = table(
  ['', ''],
  [
    [
      'Date',
      `${result.date.slice(0, 10)}, commit ${result.code.commit}${result.code.changed ? ' with changes' : ''}`,
    ],
    [
      'Machine',
      `${result.machine.cpu}, ${cores} threads, ${Math.round(result.machine.memory / 1024 ** 3)} GB, ${result.machine.system}`,
    ],
    [
      'Cores',
      masks
        ? `servers ${masks.servers}, load generators and script ${masks.generators}, as masks of threads`
        : 'not kept apart',
    ],
    ['Node.js', result.machine.node],
    ...(result.database
      ? [
          [
            'PostgreSQL',
            `${result.database.version}, ${number(result.database.orders)} orders, storage: ${result.database.storage}`,
          ],
        ]
      : []),
    [
      'Rounds',
      `${Math.min(...rounds)} to ${Math.max(...rounds)}, of ${result.settings.duration} s, and ${result.settings.latencyDuration} s for latencies`,
    ],
    ['Measurements that did not count', `${discarded}`],
  ],
)
const slow = Object.entries(result.rates).filter(([, { rate }]) => rate < 500)
tables.reading = [
  '- **Bold, and ≈ in a chart, is the best and every tie with it.** The rounds of a tie overlap: a difference was not shown. It does not mean that the two are equal.',
  '- **The number is the median of the rounds**, and ± is half of the distance between the lowest and the highest.',
  masks &&
    '- **The servers have physical cores of their own**, and so do the processes that send. PostgreSQL in Docker does not follow that: it runs where the system puts it, also on the same cores.',
  '- **Memory is what the process has in physical memory** (the working set on Windows, the resident set on Linux), asked for every 100 ms. A shorter peak is not seen.',
  '- **The answers are compared before and after a measurement.** During it only their status and length are read, so a wrong body in the middle would not be seen.',
  '- **The delivery of an event has the work of the measuring process in it**, which is the client of all connections. The CPU time is only that of the server.',
  `- **Every server first answers the same mix of requests** for ${result.settings.mix} s, and then each request for ${result.settings.warmup} s, before it is measured.`,
  slow.length > 0 &&
    `- **Latencies take ${result.settings.latencyDuration} s, and ${result.settings.latencyDuration * 2.5} s below 500 requests per second** (${slow.map(([name]) => REQUESTS[name]).join(', ')}), so that a p99 is more than a few requests.`,
]
  .filter(Boolean)
  .join('\n')
tables.versions = table(
  ['', 'Packages'],
  of.variants('main', 'usual', 'part').map((name) => [
    variants[name]!.label,
    Object.entries(variants[name]!.versions)
      .map(([name, version]) => `${name} ${version}`)
      .join(', '),
  ]),
).replace('--:', '---')

// The charts have a folder that only this script writes to.
const page = join(root, 'docs/benchmarks.md')
const folder = options.draft ? join(results, options.name, 'report') : join(root, 'docs/benchmarks')
mkdirSync(folder, { recursive: true })
for (const file of readdirSync(folder)) if (file.endsWith('.svg')) rmSync(join(folder, file))
for (const [name, svg] of Object.entries(charts)) writeFileSync(join(folder, `${name}.svg`), svg)

const all = Object.entries(tables).map(
  ([name, text]) => [name, `<!-- ${name} -->\n\n${text}\n\n<!-- /${name} -->`] as const,
)
const blocks = join(options.draft ? folder : join(results, options.name), 'tables.md')
const doubts = result.doubts.length > 0 ? `NOT A RESULT: ${result.doubts.join(', ')}.\n\n` : ''
writeFileSync(blocks, `${doubts}${all.map(([, block]) => block).join('\n\n')}\n`)

if (!options.draft && existsSync(page)) {
  let text = readFileSync(page, 'utf8').replaceAll('\r\n', '\n')
  const missing: string[] = []
  for (const [name, block] of all) {
    const from = text.indexOf(`<!-- ${name} -->`)
    const end = `<!-- /${name} -->`
    const to = text.indexOf(end, from)
    if (from === -1 || to === -1) missing.push(name)
    else text = text.slice(0, from) + block + text.slice(to + end.length)
  }
  writeFileSync(page, text)
  console.log(
    `docs/benchmarks.md is up to date${missing.length ? `. It has no place for ${missing.join(', ')}` : ''}`,
  )
}
console.log(`${Object.keys(charts).length} charts in ${folder}`)
console.log(`${all.length} tables in ${blocks}`)

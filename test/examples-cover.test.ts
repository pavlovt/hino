import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, vi } from 'vitest'

// Only workerd has it.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

/**
 * Every value that the package exports is used by some example (its tests count), or is listed
 * here with the reason why not. Types are not counted: they are not there at run time.
 */
const META = 'raw metadata: createDecorator() and SetMetadata are the public way'
const PROBLEMS = 'for a plugin that answers on its own: an application uses renderProblem and mapError'

const R2 = 'needs an R2 bucket: docs/cloudflare.md shows it, and test/cloudflare uses it on workerd'

const NOT_SHOWN: Record<string, string> = {
  'hinojs App': 'the class of what createApp() returns: applications use only its type',
  'hinojs Container': 'internal: the app holds it, and app.get() is the way in',
  'hinojs Token': 'the class behind createToken()',
  'hinojs ExecutionContext': 'the class of what a guard is given: used as a type',
  'hinojs Reply': 'the class behind reply()',
  'hinojs SseMessage': 'the class behind sse()',
  'hinojs VIEW_RENDERER': 'for an adapter of another view library, as braceml() is',
  'hinojs checkValueAsync': 'checkValue() for a schema that has to wait: docs/validation.md shows it',
  'hinojs getClassMeta': META,
  'hinojs setClassMeta': META,
  'hinojs updateClassMeta': META,
  'hinojs updateMemberMeta': META,
  'hinojs titleFor': 'internal',
  'hinojs problemResponse': PROBLEMS,
  'hinojs sendProblem': PROBLEMS,
  'hinojs renderError': PROBLEMS,
  'hinojs resolveError': PROBLEMS,
  'hinojs/drizzle testDatabase': 'deprecated: the old name of memoryDatabase()',
  'hinojs/cloudflare r2Storage': R2,
  'hinojs/node serveApp': 'needs a built front end: docs/deployment.md shows it, and test/node uses it',
  'hinojs/schedule nodeScheduleAdapter': 'what schedules() uses when it is given no adapter',
  'hinojs/events EventType': 'the class behind createEvent()',
  'hinojs/queue QueueDefinition': 'the class behind createQueue()',
  'hinojs/queue MemoryQueueAdapter': 'the class behind memoryQueue()',
  'hinojs/better-auth BetterAuth': 'betterAuthToken() is the typed way to the same token',
  'hinojs/brace-auth BraceAuth': 'braceAuthToken() is the typed way to the same token',
  'hinojs/graphql signalOf': 'for a method that polls: feed() of the example ends by itself',
  'hinojs/graphql depthLimit': 'for another GraphQL server: graphql() has the option maxDepth',
  'hinojs/outbox/sql sqlOutbox':
    'for a client Hino does not name: kyselyOutbox() and prismaOutbox() are shown, docs/outbox.md shows it',
  'hinojs/outbox/sql Outbox':
    'the Outbox of the entry that sqlOutbox() is from, as the examples use the others',
  'hinojs/outbox/sql testOutbox': 'the testOutbox of that entry, the same function as that of the others',
}

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  exports: Record<string, string | { import?: string }>
}

/** `hinojs`, `hinojs/auth/jwt`, … with the source file behind each one. */
const entries = Object.entries(manifest.exports).flatMap(([key, target]) =>
  typeof target === 'object' && target.import
    ? [
        {
          name: `hinojs${key.slice(1)}`,
          source: target.import.replace('./dist/', '../src/').replace(/\.js$/, '.ts'),
        },
      ]
    : [],
)

/** An import, or a re-export, with names in braces. It starts its line, so one in a comment does not count. */
const IMPORT = /^(?:import|export)\s+(type\s+)?(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s*'(hinojs[^']*)'/gm

/** `entry name` of everything that the examples import as a value. An unused import fails lint. */
const imported = () => {
  const found = new Set<string>()
  const directory = join(root, 'examples')
  for (const file of readdirSync(directory, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file) || file.includes('node_modules')) continue
    const code = readFileSync(join(directory, file), 'utf8')
    for (const [, type, names, from] of code.matchAll(IMPORT)) {
      if (type) continue
      for (const name of names!.split(',')) {
        // `X as Y` imports X. `type X` is not a value.
        const [value] = name.trim().split(/\s+as\s+/)
        if (value && !value.startsWith('type ')) found.add(`${from} ${value}`)
      }
    }
  }
  return found
}

test('every runtime export is shown by an example, or says why not', async () => {
  const exported: string[] = []
  for (const { name, source } of entries) {
    const module = (await import(source)) as object
    exported.push(...Object.keys(module).map((value) => `${name} ${value}`))
  }
  const shown = imported()

  expect({
    missing: exported.filter((name) => !shown.has(name) && !(name in NOT_SHOWN)),
    listedButNotExported: Object.keys(NOT_SHOWN).filter((name) => !exported.includes(name)),
    listedButShown: Object.keys(NOT_SHOWN).filter((name) => shown.has(name)),
  }).toEqual({ missing: [], listedButNotExported: [], listedButShown: [] })
}, 120_000)

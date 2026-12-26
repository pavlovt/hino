// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import { z } from 'zod'
import type { App } from '../../src/index.js'
import { type Command, command, consoleCommand, runCommand, runCommands } from '../../src/tasks/index.js'

type Expect<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

// The same names on both sides, with optional keys, defaults and positionals.
command({
  options: { count: { type: 'string' }, 'dry-run': { type: 'boolean' } },
  positionals: ['domain', 'files...'],
  args: z.object({
    count: z.coerce.number().default(1),
    'dry-run': z.boolean().optional(),
    domain: z.string().optional(),
    files: z.array(z.string()),
  }),
  run(args) {
    type Count = Expect<Equal<typeof args.count, number>>
    type Dry = Expect<Equal<(typeof args)['dry-run'], boolean | undefined>>
    const used: [Count, Dry] = [true, true]
    void used
  },
})
command({ args: z.object({}), run: () => {} })
command({ positionals: ['a'], args: z.object({ a: z.string() }), run: () => {} })
command({ options: { a: { type: 'string' } }, args: z.strictObject({ a: z.string() }), run: () => {} })
// A transform may rename: what counts is what the schema takes.
command({
  options: { count: { type: 'string' } },
  args: z.object({ count: z.string() }).transform(({ count }) => ({ n: Number(count) })),
  run(args) {
    type N = Expect<Equal<typeof args.n, number>>
    const used: N = true
    void used
  },
})
// The names of a union are those of all its members.
command({
  options: { a: { type: 'string' }, b: { type: 'string' } },
  args: z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]),
  run: () => {},
})
// A schema that does not list its keys cannot be compared.
command({ options: { a: { type: 'string' } }, args: z.looseObject({}), run: () => {} })
command({ options: { a: { type: 'string' } }, args: z.record(z.string(), z.string()), run: () => {} })
command({ options: { a: { type: 'boolean' } }, run: (args) => void args.a })

command({
  options: { 'dry-run': { type: 'boolean' } },
  // @ts-expect-error: declared as `dry-run`, taken as `dryRun`.
  args: z.object({ dryRun: z.boolean().default(false) }),
  run: () => {},
})
command({
  // @ts-expect-error: the schema takes an optional name that is not declared.
  args: z.object({ force: z.boolean().optional() }),
  run: () => {},
})
command({
  options: { a: { type: 'string' } },
  // @ts-expect-error: a key with a default that no option gives.
  args: z.object({ a: z.string(), b: z.string().default('x') }),
  run: () => {},
})
command({
  options: { a: { type: 'string' }, b: { type: 'string' } },
  // @ts-expect-error: a declared option that the schema does not have.
  args: z.object({ a: z.string() }),
  run: () => {},
})
command({
  positionals: ['files...'],
  // @ts-expect-error: a declared positional that the schema does not have.
  args: z.object({}),
  run: () => {},
})

// `runCommand()` gives what `run` returns, awaited.
export async function results(app: App) {
  const counted = await runCommand(app, command({ run: async () => ({ count: 1 }) }))
  const typed = await runCommand(app, command({ args: z.object({}), run: () => 'text' }))
  const commands = { counted: command({ run: () => 1 }), console: consoleCommand }
  const listed = await runCommand(app, commands.counted)
  const loose: Command = commands.counted
  await runCommands({}, commands)
  type Counted = Expect<Equal<typeof counted, { count: number }>>
  type Typed = Expect<Equal<typeof typed, string>>
  type Listed = Expect<Equal<typeof listed, number>>
  const used: [Counted, Typed, Listed, Command] = [true, true, true, loose]
  return used
}

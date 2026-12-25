// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import { z } from 'zod'
import { command } from '../../src/tasks/index.js'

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

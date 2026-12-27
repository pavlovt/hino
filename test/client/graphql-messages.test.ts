// What the compiler says about a mistake in a query. Each case is a small file with `//!` on the lines where an error
// has to be. The words are a promise to who reads them: change them here when they are changed on purpose.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url))
const start = `import { createGraphqlClient, type Selection } from 'hinojs/client'
import { type Book, schema } from './graphql-schema.js'
export const gql = createGraphqlClient(schema)
export declare const id: string
export declare const text: string
export declare const wide: boolean
`

type Case = { code: string; says: string[]; limit?: number }
const SHORT = 300

const cases: Record<string, Case> = {
  'a field that the type does not have': {
    code: `gql.query({
  book: {
    $: { id },
    title: true,
    prize: true, //!
  },
})`,
    says: [`Type 'true' is not assignable to type '"'prize' is not a field of Book"'.`],
  },
  'the same at the root, with fields': {
    code: `gql.query({
  failing: true,
  boook: { title: true }, //!
})`,
    says: [`'boook' is not a field of Query`],
  },
  'a field of one case, outside of it': {
    code: `gql.query({
  node: {
    $: { id },
    year: true, //!
  },
})`,
    says: [`'year' is a field of Book, and not of Query.node: ask for it in $on`],
  },
  'an argument that the field does not have': {
    code: `gql.query({
  books: {
    $: {
      last: 1, //!
    },
    title: true,
  },
})`,
    says: [`Type 'number' is not assignable to type '"'last' is not an argument of Query.books"'.`],
  },
  'an argument of a field that has none': {
    code: `gql.query({
  books: {
    author: {
      $: { first: 1 }, //!
      name: true,
    },
  },
})`,
    says: [`'first' is not an argument of Book.author`],
  },
  'a required argument that is missing': {
    code: `gql.query({
  failing: true,
  book: { title: true }, //!
})`,
    says: [`is not assignable to type '"Query.book needs the argument 'id' in $"'`],
  },
  'the same of a plain value, and beside another argument': {
    code: `gql.query({
  books: {
    price: true, //!
    reviews: {
      $: { after: 'a' }, //!
      stars: true,
    },
  },
})`,
    says: [
      `Book.price needs the argument 'currency' in $`,
      `Property 'first' is missing in type '{ after: string; }'`,
    ],
    limit: 320,
  },
  'a value of another type': {
    code: `gql.query({
  readers: {
    $: {
      role: 'ADMIN', //!
    },
  },
})`,
    says: [`Type '"ADMIN"' is not assignable to type 'Role'.`],
  },
  'a field that an input does not have': {
    code: `gql.mutation({
  addBook: {
    $: {
      input: {
        title: 'Dune',
        yaer: 1965, //!
      },
    },
    id: true,
  },
})`,
    says: [`'yaer' is not in the argument 'input' of Mutation.addBook`],
  },
  'a case that `$on` does not have': {
    code: `gql.query({
  search: {
    $: { text },
    $on: {
      Review: { stars: true }, //!
    },
  },
})`,
    says: [`'Review' is not a case of Query.search`],
  },
  'two cases with one key and different shapes': {
    code: `gql.query({
  search: {
    $: { text },
    $on: {
      Book: { note: true }, //!
      Author: { note: true }, //!
    },
  },
})`,
    says: [
      `'note' of Book clashes with another 'note' here: give it another name, such as 'other:note'`,
      `'note' of Author clashes with another 'note' here`,
    ],
  },
  '`true` for an object': {
    code: `gql.query({
  books: true, //!
})`,
    says: [
      `Type 'true' is not assignable to type '"Query.books is an object: ask for its fields with { ... }"'.`,
    ],
  },
  'fields under a plain field': {
    code: `gql.query({
  failing: { title: true }, //!
})`,
    says: [`Query.failing is a plain value and has no fields: ask for it with true`],
  },
  'fields under a plain field with arguments': {
    code: `gql.query({
  settings: {
    title: true, //!
  },
})`,
    says: [`Query.settings is a plain value and has no field 'title'`],
  },
  'no field': {
    code: `gql.query({
  book: { $: { id } }, //!
})`,
    says: [`Property '"a field of Book"' is missing in type '{ $: { id: string; }; }'`],
  },
  'no field, without arguments and in a case': {
    code: `gql.query({
  books: {}, //!
  search: {
    $: { text },
    $on: { Book: {} }, //!
  },
})`,
    says: [`Type '{}' is not assignable to type '"Ask for a field of Book here"'.`],
  },
  'no case': {
    code: `gql.query({
  search: {
    $: { text },
    $on: {}, //!
  },
})`,
    says: [`Type '{}' is not assignable to type 'OneCase<Hit>'.`],
  },
  'nothing, or no argument, in a condition': {
    code: `gql.query({
  failing: true,
  book: wide && { $: { id } }, //!
  'other:book': wide && { title: true }, //!
  'last:book': wide && { $: {}, title: true }, //!
  search: wide && { $: { text }, $on: { Book: { title: true, name: true } } }, //!
})`,
    says: [
      `"Ask for a field of Book here"`,
      `"Query.book needs the argument 'id' in $"`,
      `"The argument 'id' is missing"`,
      `"'name' is not a field of Book"`,
    ],
    limit: 400,
  },
  'another value': {
    code: `gql.query({
  failing: 'yes', //!
})`,
    says: [`Query.failing is true, an object, or false to leave it out`],
  },
  'two fields of a subscription': {
    code: `gql.subscription({
  count: true, //!
  live: true, //!
})`,
    says: ['A subscription asks for one field'],
  },
  'an option that a query does not have': {
    code: `gql.query(
  { failing: true },
  {
    partial: true,
    retry: false, //!
  },
)`,
    says: [`'retry' is not an option of this call`],
  },
  'a constant without `satisfies` in a query with conditions': {
    code: `const card = {
  id: true,
  title: true,
  year: true,
  prize: true,
  author: { id: true, name: true },
  reviews: { $: { first: 5 }, stars: true, text: true, at: true },
} as const
const list = { ...card, note: true, role: true, isbn: true, related: card } as const
gql.query({
  book: wide && { $: { id }, ...list }, //!
  books: !wide && list, //!
})`,
    says: [`is not assignable to type '"'prize' is not a field of Book"'`],
    limit: 600,
  },
  'an argument in a condition': {
    code: `gql.query({
  failing: true,
  readers: wide && { $: { role: 'ADMIN' } }, //!
  books: text && { $: { last: 1 }, id: true }, //!
})`,
    says: [`The argument 'role' has another type`, `'last' is not an argument of Query.books`],
    limit: 300,
  },
  'a constant with `satisfies`': {
    code: `export const card = {
  title: true,
  titel: true, //!
} as const satisfies Selection<Book>`,
    says: [`'titel' does not exist in type 'Selection<Book>'. Did you mean to write 'title'?`],
  },
  'a missing argument in a constant with `satisfies`': {
    code: `export const card = {
  title: true,
  reviews: { stars: true }, //!
} as const satisfies Selection<Book>`,
    says: [`Selection<Review>`, `Property '$' is missing`],
    limit: 600,
  },
}

const names = Object.keys(cases)
const out = join(root, `.tmp/graphql-messages-${process.pid}`)

/** The errors of each case, from one run of the compiler: about half a second. */
function compile(): { line: number; message: string }[][] {
  mkdirSync(out, { recursive: true })
  try {
    copyFileSync(join(root, 'test/client/graphql-schema.ts'), join(out, 'graphql-schema.ts'))
    names.forEach((name, i) => {
      writeFileSync(join(out, `case${i}.ts`), start + cases[name]!.code)
    })
    writeFileSync(
      join(out, 'tsconfig.json'),
      JSON.stringify({ extends: '../../tsconfig.json', include: ['./*.ts'], exclude: [] }),
    )
    const tsc = join(root, 'node_modules/typescript/bin/tsc')
    const { stdout } = spawnSync(process.execPath, [tsc, '-p', out, '--pretty', 'false'], {
      encoding: 'utf8',
    })
    const found: { line: number; message: string }[][] = names.map(() => [])
    // The lines that go on with an error begin with a space.
    for (const error of stdout.trim().split(/\r?\n(?! )/)) {
      const at = /case(\d+)\.ts\((\d+),\d+\): error TS\d+: ([\s\S]*)/.exec(error)
      if (!at) throw new Error(`The compiler said something else: ${error}`)
      found[Number(at[1])]!.push({ line: Number(at[2]), message: at[3]! })
    }
    return found
  } finally {
    rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

let errors: ReturnType<typeof compile> | undefined

test.each(names.map((name, i) => [name, i] as const))('%s', (name, i) => {
  errors ??= compile()
  const { code, says, limit = SHORT } = cases[name]!
  const marked = `${start}${code}`.split('\n').flatMap((line, at) => (line.endsWith('//!') ? [at + 1] : []))
  const found = errors[i]!
  expect(found.map(({ line }) => line)).toEqual(marked)
  const all = found.map(({ message }) => message).join('\n')
  for (const words of says) expect(all).toContain(words)
  for (const { message } of found) {
    expect(message.length, message).toBeLessThan(limit)
    expect(message).not.toMatch(/No overload|'never'/)
  }
})

// What the client reads from a document of another tool, and the printer, against `print` of `graphql`.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type DocumentNode, parse, print } from 'graphql'
import { describe, expect, test } from 'vitest'
import { operationOf, printDocument } from '../../src/client/document.js'
import { createGraphqlClient } from '../../src/client/index.js'

const OPERATIONS = fileURLToPath(new URL('../../integrations/store-api/operations', import.meta.url))
const bare = (text: string) => parse(text, { noLocation: true })
/** The tree as data. Whether a text was written as a block is no part of its meaning. */
const tree = (text: string) =>
  JSON.parse(JSON.stringify(bare(text), (key, value) => (key === 'block' ? undefined : value)))

const documents: Record<string, string> = {
  shorthand: '{ a }',
  'no name': 'query { a } ',
  'a name alone': 'mutation M { a }',
  subscription: 'subscription S($id: ID!) { a(id: $id) { b } }',
  'types of variables':
    'query Q($a: Int, $b: [Int], $c: [[ID!]!]!, $d: In!) { a(a: $a, b: $b, c: $c, d: $d) }',
  'defaults of variables':
    'query Q($a: Int = 1, $b: [Int] = [1, 2], $c: In = { a: { b: null }, c: [] }, $d: E = RED, $e: String = "a", $f: Boolean = false) { a }',
  'directives of variables': 'query Q($a: Int = 1 @x @y(a: 1), $b: Int @z) { a }',
  'directives of an operation': 'query Q($a: Int) @live @cache(for: 60, by: ["a"]) { a }',
  'directives without a name': 'query @live { a }',
  'aliases and arguments': '{ x: a(b: 1, c: "d") { y: e } z: a }',
  'directives of fields':
    'query Q($w: Boolean!) { a @include(if: $w) @skip(if: false) { b } c(d: 1) @x e @y { f } }',
  'numbers and names': '{ a(b: -1, c: 0, d: 1.5e10, e: -0.5E-3, f: true, g: false, h: null, i: RED, j: on) }',
  'lists and objects': '{ a(b: [], c: {}, d: [[1], [{ e: [$x, null] }]], f: { g: { h: "i" } }) }',
  texts: String.raw`{ a(b: "", c: "\"\\\/\b\f\n\r\t", d: "\u00e9\u{1F600}é😀", e: "{ # no comment", f: " \u2028 ") }`,
  'block texts': '{ a(b: """one""", c: """\n    first\n      second \\""" "third"\n\n  """, d: """""") }',
  'inline fragments':
    '{ a { ... on B { c } ... @include(if: true) { d } ... { e } ... on F @x(y: 1) { g } } }',
  'fragments and spreads':
    'query Q { a { ...B ...C @include(if: true) } } fragment B on D { e } fragment C on D @x { ...B f(g: "h") }',
  'names that are words':
    'query query { type fragment: query on } fragment mutation on on { null: true false }',
  'several operations': 'query A { a } mutation B { b } subscription C { c }',
  comments: '# one { "\nquery Q( # two\n $a: Int, ) { a, b # three }\n }',
  ...Object.fromEntries(
    readdirSync(OPERATIONS)
      .filter((file) => file.endsWith('.graphql'))
      .map((file) => [`the store: ${file}`, readFileSync(join(OPERATIONS, file), 'utf8')]),
  ),
}

test('the operations of the store are among the documents', () => {
  expect(Object.keys(documents).filter((name) => name.startsWith('the store')).length).toBeGreaterThan(30)
})

test.each(Object.entries(documents))('prints what `print` prints: %s', (_name, text) => {
  const printed = printDocument(bare(text))
  expect(tree(printed)).toEqual(tree(print(bare(text))))
  expect(tree(printed)).toEqual(tree(text))
})

test.each(Object.entries(documents))('finds the operations of a text as `parse` does: %s', (_name, text) => {
  for (const node of bare(text).definitions) {
    if (node.kind !== 'OperationDefinition' || (!node.name && bare(text).definitions.length > 1)) continue
    const method = node.operation === 'subscription' ? 'listen' : 'send'
    const wrong = method === 'send' ? 'listen' : 'send'
    expect(operationOf(text, undefined, node.name?.value, method)).toEqual({
      query: text,
      variables: {},
      ...(node.name && { operationName: node.name.value }),
    })
    expect(() => operationOf(text, undefined, node.name?.value, wrong)).toThrow(`is a ${node.operation}.`)
  }
})

describe('what is sent of a document', () => {
  const TEXT = 'query  Q { a }  # as it was'
  const sent = (document: DocumentNode, name?: string) => operationOf(document, undefined, name, 'send')

  test('the source, when the document has it', () => {
    expect(sent(parse(TEXT)).query).toBe(TEXT)
    expect(sent(bare(TEXT)).query).toBe('query Q{a}')
    expect(operationOf(new String(TEXT), { b: 1 }, undefined, 'send')).toEqual({
      query: TEXT,
      variables: { b: 1 },
      operationName: 'Q',
    })
  })

  test('the tree, when a tool added a fragment that the source does not have', () => {
    const document = parse('query Q { a { ...F } }')
    const whole = {
      ...document,
      definitions: [...document.definitions, ...bare('fragment F on A { b }').definitions],
    }
    expect(sent(whole as DocumentNode).query).toBe('query Q{a{...F}} fragment F on A{b}')
  })

  test('one operation of several is named', () => {
    const several = bare('query A { a } query B { b }')
    expect(() => sent(several)).toThrow('the document has several operations: A, B. Say which with `name`.')
    expect(sent(several, 'B')).toMatchObject({ operationName: 'B', query: 'query A{a} query B{b}' })
    expect(() => sent(several, 'C')).toThrow('the document has no operation "C". What it has: A, B.')
    expect(() => sent(bare('{ a }'), 'C')).toThrow('What it has: one without a name.')
  })

  test.each<[string, unknown, string]>([
    ['a fragment alone', bare('fragment F on A { b }'), 'no query, mutation or subscription'],
    ['the same as text', 'fragment query on A { b }', 'no query, mutation or subscription'],
    ['an empty text', '', 'no query, mutation or subscription'],
    ['a selection', { a: true }, 'a document is a text, or what'],
    ['nothing', undefined, 'a document is a text, or what'],
    ['a schema', bare('type A { b: Int } query Q { a }'), 'with ObjectTypeDefinition cannot be sent'],
  ])('refuses %s', (_name, document, message) => {
    expect(() => sent(document as DocumentNode)).toThrow(message)
  })
})

describe('a client without the file of the schema', () => {
  const calls: { url: string; body: unknown }[] = []
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) })
    return Response.json({ data: { a: 1 } })
  }

  test('sends a document, with its options', async () => {
    const gql = createGraphqlClient({ baseUrl: 'https://api.example.com', path: '/api/graphql', fetch })
    expect(await gql.send('query Q { a }')).toEqual({ a: 1 })
    expect(calls.at(-1)).toEqual({
      url: 'https://api.example.com/api/graphql',
      body: { query: 'query Q { a }', variables: {}, operationName: 'Q' },
    })
    expect(Object.keys(gql).sort()).toEqual(['listen', 'send'])
  })

  test('options in the place of the variables are refused', async () => {
    const gql = createGraphqlClient({ fetch })
    const wrong = gql.send as (document: string, variables: object) => Promise<unknown>
    await expect(wrong('query Q { a }', { fetch })).rejects.toThrow('Write send(document, {}, options).')
    const stream = gql.listen as (document: string, variables: object) => AsyncIterable<unknown>
    expect(() => stream('subscription S { a }', { signal: new AbortController().signal })).toThrow(
      'Write listen(document, {}, options).',
    )
  })

  test.each<[string, object]>([
    ['headers', { headers: { Authorization: 'Bearer secret' } }],
    ['headers beside a variable', { id: 1, headers: { Authorization: 'Bearer secret' } }],
    ['name with another', { name: 'Q', partial: true }],
    ['partial', { partial: true }],
    ['retry', { retry: false }],
    ['fetch', { fetch }],
    ['signal', { signal: new AbortController().signal }],
  ])('each option in the place of the variables is refused: %s', async (_name, options) => {
    const gql = createGraphqlClient({ fetch })
    const before = calls.length
    const said = (method: string) =>
      `hino client: the second argument of ${method}() is the variables, and it has the options. ` +
      `Write ${method}(document, {}, options).`
    const send = gql.send as (document: unknown, variables: object, call?: object) => Promise<unknown>
    const listen = gql.listen as (document: unknown, variables: object) => AsyncIterable<unknown>
    for (const text of ['query Q($id: Int) { a(id: $id) }', 'query Q { a(b: { headers: 1 }) }', '{ a }']) {
      await expect(send(text, options)).rejects.toThrow(said('send'))
      await expect(send(new String(text), options)).rejects.toThrow(said('send'))
      await expect(send(parse(text), options)).rejects.toThrow(said('send'))
      await expect(send(bare(text), options)).rejects.toThrow(said('send'))
    }
    expect(() => listen('subscription S { a }', options)).toThrow(said('listen'))
    // Which operation is meant says `name`, and here that is one of the options.
    await expect(send('query Q { a } query R { b }', options)).rejects.toThrow(said('send'))
    expect(calls).toHaveLength(before)
  })

  test('a row with a `name` is sent whole, unless `name` could say which operation is meant', async () => {
    const gql = createGraphqlClient({ fetch })
    const send = gql.send as (document: unknown, variables: object) => Promise<unknown>
    const row = { id: 1, name: 'Ada' }
    const one = 'mutation Remove($id: Int) { remove(id: $id) } fragment F on A { b }'
    for (const document of [one, parse(one)]) {
      await send(document, row)
      expect(calls.at(-1)!.body).toMatchObject({ variables: row, operationName: 'Remove' })
    }
    await expect(send(`${one} query Other { a }`, row)).rejects.toThrow('it has the options')
  })

  test('a variable that has the name of an option is sent, where the document declares it', async () => {
    const gql = createGraphqlClient({ fetch })
    const send = gql.send as (document: unknown, variables: object, call?: object) => Promise<unknown>
    const all = { name: 'Ada', headers: ['a'], partial: true, retry: 2, signal: 'red', fetch: 'all' }
    const declared = `(
      # $none: Int
      $name: String = "$headers", $ headers: [String!]!, $partial: Boolean = true @x(y: "$z")
      $retry:Int,$signal: Color = RED, $fetch: In = { a: { b: [1] } }
    )`
    const text = `query Q${declared} { a(name: $name) }`
    for (const document of [text, new String(text), parse(text), bare(text)]) {
      await send(document, all)
      expect(calls.at(-1)!.body).toMatchObject({ variables: all })
    }
    // Of several operations, the one that is meant.
    const two = 'query A($name: String) { a(name: $name) } query B { b }'
    await send(two, { name: 'Ada' }, { name: 'A' })
    expect(calls.at(-1)!.body).toMatchObject({ variables: { name: 'Ada' }, operationName: 'A' })
    // It is chosen, so `name` is a part of a row, as it is with one operation.
    await send(two, { name: 'Ada' }, { name: 'B' })
    expect(calls.at(-1)!.body).toMatchObject({ variables: { name: 'Ada' }, operationName: 'B' })
    await expect(send(two, { name: 'Ada' }, { name: 'C' })).rejects.toThrow(
      'the document has no operation "C"',
    )
    await expect(send(two, { name: 'Ada', partial: true }, { name: 'B' })).rejects.toThrow(
      'it has the options',
    )
    await expect(send('query Q { a } query R { b }', { name: 'Q' })).rejects.toThrow('it has the options')

    // No variable can be one of these.
    const wrong = 'query Q($fetch: Int, $signal: Int) { a }'
    await expect(send(wrong, { fetch })).rejects.toThrow('it has the options')
    await expect(send(wrong, { signal: AbortSignal.abort() })).rejects.toThrow('it has the options')
    // What is `undefined` is not sent, and any other name is for the server to refuse.
    await send('{ a }', { headers: undefined, other: 1 })
    expect(calls.at(-1)!.body).toMatchObject({ variables: { other: 1 } })
  })

  test('with no argument at all', () => {
    expect(Object.keys(createGraphqlClient()).sort()).toEqual(['listen', 'send'])
  })
})

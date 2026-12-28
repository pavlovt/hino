/**
 * Checks every operation in `operations/` against the schema, and prints what each asks for, as `graphqlCost()`
 * of Hino measures it. Each file in `rejected/` must be refused, with the one error that its first line names.
 *
 * From the folder `integrations`: pnpm --filter store-api check:operations
 */
import { readdirSync, readFileSync } from 'node:fs'
import { buildSchema, type DocumentNode, Kind, parse, print, validate } from 'graphql'
import { type GraphqlCost, graphqlCost } from 'hinojs/graphql'
import { graphqlLimits } from '../src/list-sizes.js'
import { scalars } from '../src/scalars.js'
import { typeDefs } from '../src/type-defs.js'
import { samples } from './samples.js'

const schema = buildSchema(typeDefs)
const problems: string[] = []

const read = (folder: string) => {
  const url = new URL(`../${folder}/`, import.meta.url)
  return readdirSync(url)
    .filter((file) => file.endsWith('.graphql'))
    .map((file) => ({
      file,
      name: file.replace('.graphql', ''),
      text: readFileSync(new URL(file, url), 'utf8'),
    }))
}

type Row = { operation: string; kind: string } & Pick<GraphqlCost, 'cost' | 'depth' | 'rootFields'>

const rows: Row[] = []
const fragments = new Map<string, { text: string; file: string }>()
const operations = read('operations')

for (const { file, name, text } of operations) {
  if (!/^# Page: \S/.test(text)) problems.push(`${file}: the first line does not name the page`)
  let document: DocumentNode
  try {
    document = parse(text)
  } catch (error) {
    problems.push(`${file}: ${(error as Error).message}`)
    continue
  }
  const errors = validate(schema, document)
  problems.push(...errors.map(({ message }) => `${file}: ${message}`))
  if (errors.length > 0) continue

  const found = document.definitions.filter((each) => each.kind === Kind.OPERATION_DEFINITION)
  const [operation] = found
  if (!operation || found.length > 1 || operation.name?.value !== name) {
    problems.push(`${file}: it must have one operation, named ${name}`)
    continue
  }
  // A file has its own copy of a fragment. Two that have the same name must not drift apart.
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.FRAGMENT_DEFINITION) continue
    const known = fragments.get(definition.name.value)
    if (!known) fragments.set(definition.name.value, { text: print(definition), file })
    else if (known.text !== print(definition)) {
      problems.push(`${file}: the fragment ${definition.name.value} is not the one of ${known.file}`)
    }
  }
  try {
    // It throws for variables of samples.ts that do not fit.
    const { cost, depth, rootFields, refusals } = graphqlCost(schema, text, {
      ...graphqlLimits,
      scalars,
      variables: samples[name] ?? {},
    })
    rows.push({ operation: name, kind: operation.operation, cost, depth, rootFields })
    problems.push(...refusals.map(({ message }) => `${file}: ${message}`))
  } catch (error) {
    problems.push(`${file}: ${(error as Error).message}`)
  }
}

for (const name of Object.keys(samples)) {
  if (!operations.some((each) => each.name === name)) problems.push(`samples.ts: no operation ${name}`)
}

const rejected = read('rejected')
if (rejected.length === 0) problems.push('rejected/ is empty')
for (const { file, text } of rejected) {
  const expected = /^# Expect: (.+?)\r?$/m.exec(text)?.[1]
  const messages = validate(schema, parse(text)).map(({ message }) => message)
  if (messages.length === 1 && messages[0] === expected)
    console.log(`Refused as expected: ${file}: ${expected}`)
  else problems.push(`rejected/${file}: expected "${expected}", got ${JSON.stringify(messages)}`)
}

console.table(rows.sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0)))
if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exitCode = 1
} else {
  console.log(`${operations.length} operations fit the schema.`)
}

/**
 * Checks every operation in `operations/` against the schema, and prints what each asks for by Hino's own
 * rules. Each file in `rejected/` must be refused, with the one error that its first line names.
 *
 * From the root of the repository: pnpm exec tsx integrations/store-api/scripts/check-operations.ts
 */
import { readdirSync, readFileSync } from 'node:fs'
import {
  buildSchema,
  type DocumentNode,
  getVariableValues,
  Kind,
  type OperationDefinitionNode,
  parse,
  print,
  type ValidationRule,
  validate,
  // The repository's copy, by its path, since the cost and the limits below use that one. `graphql` refuses a
  // schema that another copy has made, and this package gets a copy of its own with the resolvers.
} from '../../../node_modules/graphql/index.js'
// `hinojs/graphql` has no function for the cost or the number of root fields, so these come from the source.
import { costCheck } from '../../../src/graphql/cost.js'
import { depthLimit, rootFieldLimit } from '../../../src/graphql/limits.js'
import { limits, listSizes } from '../src/list-sizes.js'
import { withScalars } from '../src/scalars.js'
import { typeDefs } from '../src/type-defs.js'
import { samples } from './samples.js'

// The types say that the two copies of `graphql` are not one. The scalars get functions only, so it is no matter.
const schema = withScalars(buildSchema(typeDefs) as never) as unknown as ReturnType<typeof buildSchema>
const problems: string[] = []

/** With 1 as the most, the refusal says the cost. It also stops for a list that has no size. */
const checkCost = costCheck(schema, { max: 1, fields: listSizes })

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

/** The smallest limit that lets the operation through. */
const smallest = (document: DocumentNode, limit: (most: number) => ValidationRule): number => {
  let most = 1
  while (validate(schema, document, [limit(most)]).length > 0) most++
  return most
}

function measure(document: DocumentNode, operation: OperationDefinitionNode, name: string) {
  const variables = samples[name] ?? {}
  // First, since the cost of an operation with wrong variables is not counted.
  const { errors } = getVariableValues(schema, operation.variableDefinitions ?? [], variables)
  if (errors) return errors.map(({ message }) => `${name}: samples.ts: ${message}`)
  const refusal = checkCost(document, operation, variables)
  if (refusal && refusal.extensions.code !== 'COST') return [`${name}: ${refusal.message}`]
  return {
    operation: name,
    kind: operation.operation,
    cost: Number(refusal?.extensions.cost ?? 1),
    depth: smallest(document, depthLimit),
    rootFields: smallest(document, rootFieldLimit),
  }
}

const rows: Exclude<ReturnType<typeof measure>, string[]>[] = []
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
  const measured = measure(document, operation, name)
  if (Array.isArray(measured)) problems.push(...measured)
  else {
    rows.push(measured)
    const { cost, depth, rootFields } = measured
    if (cost > limits.cost || depth > limits.maxDepth || rootFields > limits.maxRootFields) {
      problems.push(`${file}: it is over a limit of list-sizes.ts`)
    }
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

console.table(rows.sort((a, b) => b.cost - a.cost))
if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exitCode = 1
} else {
  console.log(`${operations.length} operations fit the schema.`)
}

// Documents of other tools: gql.tada, GraphQL Code Generator, or a text. Neither of them is imported here, nor
// `graphql`: a parsed document is a plain tree, and the types are read from its shape.
import type { GraphqlStreamOptions } from './graphql.js'

/**
 * A GraphQL document whose type says what it answers and which variables it takes. gql.tada's `graphql()` gives one,
 * and so does GraphQL Code Generator, as a `TypedDocumentNode` or as a string with types. A text alone fits too, and
 * then nothing is known of the answer.
 */
export type TypedDocument<R = unknown, V = any> = (
  | string
  | String
  | { readonly kind: string; readonly definitions: readonly unknown[] }
) & {
  /** Only a type. */
  __apiType?: (variables: V) => R
}

export type OperationKind = 'query' | 'mutation' | 'subscription'
/** With the names of the variables that it declares. */
type Operation = { kind: OperationKind; name: string | undefined; variables: string[] }
type Definition = Operation | 'fragment'
/** What is sent of a document, and the operations in it. */
type Source = { text: string; operations: Operation[] }
type Tree = { kind: string; [key: string]: any }

const isOperation = (each: Definition): each is Operation => each !== 'fragment'

const listed = (nodes: readonly Tree[] | undefined, open: string, between: string, close: string): string =>
  nodes && nodes.length > 0 ? open + nodes.map(printNode).join(between) + close : ''
const directivesOf = (node: Tree): string => listed(node.directives, ' ', ' ', '')

function printNode(node: Tree): string {
  switch (node.kind) {
    case 'Name':
    case 'IntValue':
    case 'FloatValue':
    case 'EnumValue':
      return node.value
    case 'StringValue':
      // Every escape of JSON is one of GraphQL. A block string becomes a plain one with the same value.
      return JSON.stringify(node.value)
    case 'BooleanValue':
      return String(node.value)
    case 'NullValue':
      return 'null'
    case 'Variable':
      return `$${node.name.value}`
    case 'ListValue':
      return `[${node.values.map(printNode).join(',')}]`
    case 'ObjectValue':
      return `{${node.fields.map(printNode).join(',')}}`
    case 'ObjectField':
    case 'Argument':
      return `${node.name.value}:${printNode(node.value)}`
    case 'NamedType':
      return node.name.value
    case 'ListType':
      return `[${printNode(node.type)}]`
    case 'NonNullType':
      return `${printNode(node.type)}!`
    case 'Directive':
      return `@${node.name.value}${listed(node.arguments, '(', ',', ')')}`
    case 'VariableDefinition': {
      const value = node.defaultValue ? `=${printNode(node.defaultValue)}` : ''
      return `${printNode(node.variable)}:${printNode(node.type)}${value}${directivesOf(node)}`
    }
    case 'SelectionSet':
      return `{${node.selections.map(printNode).join(' ')}}`
    case 'Field': {
      const alias = node.alias ? `${node.alias.value}:` : ''
      const fields = node.selectionSet ? printNode(node.selectionSet) : ''
      return `${alias}${node.name.value}${listed(node.arguments, '(', ',', ')')}${directivesOf(node)}${fields}`
    }
    case 'FragmentSpread':
      return `...${node.name.value}${directivesOf(node)}`
    case 'InlineFragment': {
      const type = node.typeCondition ? `on ${printNode(node.typeCondition)}` : ''
      return `...${type}${directivesOf(node)}${printNode(node.selectionSet)}`
    }
    case 'FragmentDefinition':
      return (
        `fragment ${node.name.value} on ${printNode(node.typeCondition)}` +
        directivesOf(node) +
        printNode(node.selectionSet)
      )
    case 'OperationDefinition': {
      const variables = listed(node.variableDefinitions, '(', ',', ')')
      const name = node.name ? ` ${node.name.value}` : ''
      return `${node.operation}${name}${variables}${directivesOf(node)}${printNode(node.selectionSet)}`
    }
    default:
      throw new Error(`hino client: a document with ${node.kind} cannot be sent.`)
  }
}

/** The text of a parsed document, without the spaces and comments that it had. */
export const printDocument = (document: { readonly definitions: readonly unknown[] }): string =>
  (document.definitions as readonly Tree[]).map(printNode).join(' ')

const TOKEN = /"""(?:\\"""|[\s\S])*?"""|"(?:\\.|[^"\\\n\r])*"|#[^\n\r]*|[_A-Za-z][_0-9A-Za-z]*|[{}()[\]@$]/g
const KINDS = ['query', 'mutation', 'subscription']

/** What a text defines, in its order. Reads no more than that: the server says what is wrong in the rest. */
function definitionsIn(text: string): Definition[] {
  const found: Definition[] = []
  let depth = 0
  /** What was begun, and its fields have not come yet. */
  let begun: Definition | undefined
  /** The word right before was `query`, `mutation` or `subscription`. */
  let takesName = false
  /** The token right before was `$`. */
  let takesVariable = false
  for (const [token] of text.matchAll(TOKEN)) {
    if (token.startsWith('"') || token.startsWith('#')) continue
    if (token === '$') {
      takesVariable = true
      continue
    }
    if (takesVariable) {
      takesVariable = false
      // Before the fields of an operation, a variable is one that it declares.
      if (begun !== undefined && isOperation(begun)) begun.variables.push(token)
      continue
    }
    if ('})]'.includes(token)) depth--
    else if ('{([@'.includes(token)) {
      takesName = false
      if (token === '{' && depth === 0) {
        found.push(begun ?? { kind: 'query', name: undefined, variables: [] })
        begun = undefined
      }
      if (token !== '@') depth++
    } else if (depth > 0) continue
    else if (takesName && begun !== undefined && isOperation(begun)) {
      begun.name = token
      takesName = false
    } else if (begun === undefined && token === 'fragment') begun = 'fragment'
    else if (begun === undefined && KINDS.includes(token)) {
      begun = { kind: token as OperationKind, name: undefined, variables: [] }
      takesName = true
    }
  }
  return found
}

function read(document: TypedDocument): Source {
  if (typeof document === 'string' || document instanceof String) {
    const text = String(document)
    return { text, operations: definitionsIn(text).filter(isOperation) }
  }
  if (!Array.isArray(document?.definitions)) {
    throw new Error('hino client: a document is a text, or what `graphql()` or `parse()` gives.')
  }
  const definitions = document.definitions as Tree[]
  const operations = definitions
    .filter((each) => each.kind === 'OperationDefinition')
    .map((each) => ({
      kind: each.operation,
      name: each.name?.value,
      variables: ((each.variableDefinitions ?? []) as Tree[]).map((one) => one.variable.name.value),
    }))
  const source: unknown = (document as { loc?: { source?: { body?: unknown } } }).loc?.source?.body
  // A tool may add fragments to the tree alone. Then the source does not have them all.
  const isWhole = typeof source === 'string' && definitionsIn(source).length === definitions.length
  return { text: isWhole ? source : printDocument({ definitions }), operations }
}

/** A document is a constant that is sent many times, so each is read once. */
const sources = new WeakMap<object, Source>()
function sourceOf(document: TypedDocument): Source {
  if (typeof document !== 'object' || document === null) return read(document)
  let source = sources.get(document)
  if (!source) {
    source = read(document)
    sources.set(document, source)
  }
  return source
}

/** Every option of a call. The type keeps the list whole. */
const OPTIONS = Object.keys({
  signal: true,
  fetch: true,
  headers: true,
  name: true,
  partial: true,
  retry: true,
} satisfies Record<keyof GraphqlStreamOptions, true>)

/**
 * The options are the third argument. As the second they would be sent as variables, the token in `headers` too, and
 * `fetch` would not be used. A name that the document declares is a variable: a function or a signal is none. `name` is
 * looked at only while nothing says which operation is meant, since a row that is passed whole often has one.
 */
function refuseOptions(given: unknown, meant: Operation | undefined, all: Operation[], method: string): void {
  if (typeof given !== 'object' || given === null) return
  const variables = given as Record<string, unknown>
  const declared = new Set((meant ? [meant] : all).flatMap((each) => each.variables))
  const misplaced =
    typeof variables.fetch === 'function' ||
    variables.signal instanceof AbortSignal ||
    OPTIONS.some(
      (name) =>
        variables[name] !== undefined && !declared.has(name) && (name !== 'name' || meant === undefined),
    )
  if (!misplaced) return
  throw new Error(
    `hino client: the second argument of ${method}() is the variables, and it has the options. ` +
      `Write ${method}(document, {}, options).`,
  )
}

const PLACES = { query: 'send', mutation: 'send', subscription: 'listen' } as const

/** What is sent for a document, by the method `send` or `listen`. */
export function operationOf(
  document: TypedDocument,
  variables: unknown,
  name: string | undefined,
  method: 'send' | 'listen',
): { query: string; variables: Record<string, unknown>; operationName?: string } {
  const { text, operations } = sourceOf(document)
  const names = operations.map((each) => each.name ?? 'one without a name').join(', ')
  if (operations.length === 0) {
    throw new Error('hino client: the document has no query, mutation or subscription.')
  }
  const operation =
    name === undefined && operations.length > 1
      ? undefined
      : operations.find((each) => name === undefined || each.name === name)
  if (name !== undefined && !operation) {
    throw new Error(
      `hino client: the document has no operation ${JSON.stringify(name)}. What it has: ${names}.`,
    )
  }
  // Before the next refusal: `name` among the variables is why it is not known which operation is meant.
  refuseOptions(variables, operation, operations, method)
  if (!operation) {
    throw new Error(`hino client: the document has several operations: ${names}. Say which with \`name\`.`)
  }
  if (PLACES[operation.kind] !== method) {
    const what = operation.name === undefined ? 'the document' : JSON.stringify(operation.name)
    throw new Error(
      `hino client: ${what} is a ${operation.kind}. Use \`${PLACES[operation.kind]}\` for it, not \`${method}\`.`,
    )
  }
  return {
    query: text,
    variables: (variables ?? {}) as Record<string, unknown>,
    ...(operation.name !== undefined && { operationName: operation.name }),
  }
}

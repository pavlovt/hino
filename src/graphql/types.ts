import {
  type GraphQLArgument,
  type GraphQLEnumType,
  type GraphQLField,
  type GraphQLInputField,
  type GraphQLNamedType,
  type GraphQLSchema,
  type GraphQLType,
  getNamedType,
  isAbstractType,
  isCompositeType,
  isEnumType,
  isInputObjectType,
  isListType,
  isNonNullType,
  isRequiredArgument,
  isRequiredInputField,
  isScalarType,
  isSpecifiedScalarType,
  isUnionType,
} from 'graphql'

export interface GraphqlTypesOptions {
  /** The TypeScript type of each scalar of your own, as text: `{ DateTime: 'string' }`. Default `unknown`. */
  scalars?: Record<string, string>
}

const BUILT_IN = new Map(
  Object.entries({
    ID: 'string',
    String: 'string',
    Int: 'number',
    Float: 'number',
    Boolean: 'boolean',
  }),
)

/** Whose TypeScript type says which they are. */
const SAID = new Set(['String', 'Int', 'Boolean'])

/** Names that the file uses itself, and those that TypeScript takes for no type of a module. */
const REFUSED = new Set(
  (
    'Schema schema GraphqlSchema ' +
    'any bigint boolean never null number object string symbol undefined unknown void ' +
    'await break case catch class const continue debugger default delete do else enum export extends false finally ' +
    'for function if implements import in instanceof interface let new package private protected public return ' +
    'static super switch this throw true try typeof var while with yield'
  ).split(' '),
)

const fail = (message: string): never => {
  throw new Error(`hinojs/graphql: createGraphqlTypes(): ${message}`)
}

const quoted = (names: string[]): string => names.map((name) => `'${name}'`).join(' | ') || 'never'

/** The TypeScript type of a value: one that may be `null` says so. */
function textOf(type: GraphQLType): string {
  if (!isNonNullType(type)) return `${inner(type)} | null`
  return inner(type.ofType)
}

function inner(type: GraphQLType): string {
  if (!isListType(type)) {
    const { name } = getNamedType(type)
    return BUILT_IN.get(name) ?? name
  }
  const item = textOf(type.ofType)
  return item.endsWith(' | null') ? `(${item})[]` : `${item}[]`
}

const argumentText = (arg: GraphQLArgument | GraphQLInputField, required: boolean): string =>
  `${arg.name}${required ? '' : '?'}: ${textOf(arg.type)}`

function comment(lines: Array<string | null | undefined | false>, indent = ''): string[] {
  const text = lines
    .filter((line) => typeof line === 'string' && line !== '')
    .join('\n')
    .replaceAll('*/', '*\\/')
    .split(/\r\n?|\n/)
    .map((line) => line.trimEnd())
  if (text.length === 1) return text[0] === '' ? [] : [`${indent}/** ${text[0]} */`]
  return [`${indent}/**`, ...text.map((line) => `${indent} *${line && ` ${line}`}`), `${indent} */`]
}

const deprecated = (reason: string | null | undefined): string | undefined =>
  typeof reason === 'string' ? `@deprecated ${reason}`.trimEnd() : undefined

/** The fields of an object or interface, the arguments of those that have some, and the cases of an abstract type. */
function outputType(type: GraphQLNamedType, schema: GraphQLSchema): string[] {
  const possible = isAbstractType(type) ? schema.getPossibleTypes(type).map(({ name }) => name) : undefined
  const fields = fieldsOf(type)
  const lines = [`export interface ${type.name} {`, `  __typename: ${quoted(possible ?? [type.name])}`]
  for (const field of fields) {
    lines.push(...comment([field.description, deprecated(field.deprecationReason)], '  '))
    lines.push(`  ${field.name}: ${textOf(field.type)}`)
  }
  const withArguments = fields.filter(({ args }) => args.length > 0)
  if (withArguments.length > 0) {
    const all = withArguments.map(
      ({ name, args }) =>
        `${name}: { ${args.map((arg) => argumentText(arg, isRequiredArgument(arg))).join('; ')} }`,
    )
    lines.push('  /** The arguments of the fields. Not in an answer. */', `  $?: { ${all.join('; ')} }`)
  }
  // `ID` and `String` are one type in TypeScript, and two for a query that asks for both under one name.
  const leaves = fields.filter(({ type: of }) => {
    const target = getNamedType(of)
    return !isCompositeType(target) && !SAID.has(target.name)
  })
  if (leaves.length > 0) {
    const all = leaves.map((field) => `${field.name}: '${field.type}'`).join('; ')
    lines.push('  /** The scalars and enums of the schema. Not in an answer. */', `  $leaf?: { ${all} }`)
  }
  if (possible) {
    const cases = possible.map((name) => `${name}: ${name}`).join('; ')
    lines.push('  /** The types that this can be. Not in an answer. */', `  $on?: { ${cases} }`)
  }
  return [...lines, '}']
}

const fieldsOf = (type: GraphQLNamedType): GraphQLField<unknown, unknown>[] =>
  isCompositeType(type) && !isUnionType(type) ? Object.values(type.getFields()) : []

const enumText = (type: GraphQLEnumType): string => quoted(type.getValues().map(({ name }) => name))

/** The line of a type in the constant: the fields that lead further or have arguments. */
function runtimeOf(type: GraphQLNamedType): string[] {
  const fields = fieldsOf(type).flatMap(({ name, type: result, args }) => {
    const target = getNamedType(result)
    const leads = isCompositeType(target)
    if (!leads && args.length === 0) return []
    const types = args.map((arg) => `${arg.name}: '${arg.type}'`).join(', ')
    return [`${name}: [${leads ? `'${target.name}'` : 'null'}${types && `, { ${types} }`}]`]
  })
  return fields.length === 0 ? [] : [`    ${type.name}: { ${fields.join(', ')} },`]
}

/**
 * The text of a TypeScript file for a front end: the types of the schema, and the constant that
 * `createGraphqlClient` of `hinojs/client` reads. The same schema gives the same text. Writes no file.
 */
export function createGraphqlTypes(schema: GraphQLSchema, options: GraphqlTypesOptions = {}): string {
  const { scalars = {} } = options
  const all = Object.values(schema.getTypeMap()).filter(
    (type) => !type.name.startsWith('__') && !isSpecifiedScalarType(type),
  )
  for (const name of Object.keys(scalars)) {
    if (!all.some((type) => type.name === name && isScalarType(type))) {
      fail(`\`scalars\` names ${name}, and the schema has no scalar of its own with that name.`)
    }
  }
  const query = schema.getQueryType() ?? fail('the schema has no type for queries.')
  const roots = Object.entries({
    query,
    mutation: schema.getMutationType(),
    subscription: schema.getSubscriptionType(),
  }).flatMap(([kind, type]) => (type ? [[kind, type.name] as const] : []))

  const blocks = all.map((type) => {
    if (REFUSED.has(type.name)) {
      fail(`the type ${type.name} cannot have that name in the file. Give it another one in the schema.`)
    }
    if (isScalarType(type)) {
      const text = Object.hasOwn(scalars, type.name) ? scalars[type.name] : 'unknown'
      return [...comment([type.description]), `export type ${type.name} = ${text}`]
    }
    if (isEnumType(type))
      return [...comment([type.description]), `export type ${type.name} = ${enumText(type)}`]
    if (!isInputObjectType(type)) return [...comment([type.description]), ...outputType(type, schema)]
    return [
      ...comment([type.description, type.isOneOf && 'Exactly one of the fields is given.']),
      `export interface ${type.name} {`,
      ...Object.values(type.getFields()).flatMap((field) => [
        ...comment([field.description, deprecated(field.deprecationReason)], '  '),
        `  ${argumentText(field, isRequiredInputField(field))}`,
      ]),
      '}',
    ]
  })

  return `${[
    [
      '// Made by createGraphqlTypes() of hinojs/graphql from the schema. Do not edit: run the script again.',
      "import type { GraphqlSchema } from 'hinojs/client'",
    ],
    ...blocks,
    ['export interface Schema {', ...roots.map(([kind, name]) => `  ${kind}: ${name}`), '}'],
    [
      '/** What the client needs at run time: where each field leads, and the type of each argument. */',
      'export const schema: GraphqlSchema<Schema> = {',
      ...roots.map(([kind, name]) => `  ${kind}: '${name}',`),
      '  types: {',
      ...all.flatMap(runtimeOf),
      '  },',
      '}',
    ],
  ]
    .map((lines) => lines.join('\n'))
    .join('\n\n')}\n`
}

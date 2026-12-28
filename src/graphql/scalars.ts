import {
  extendSchema,
  type GraphQLInputType,
  type GraphQLScalarType,
  type GraphQLSchema,
  getNamedType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isScalarType,
  isSpecifiedScalarType,
  Kind,
  type ValueNode,
  validateSchema,
  valueFromAST,
  valueFromASTUntyped,
} from 'graphql'

/**
 * The functions of a scalar of your own, for the option `scalars` of `graphql()`. What is left out stays as the
 * schema has it: a scalar of `buildSchema` passes every value on. A `GraphQLScalarType` of a library fits too.
 */
export interface GraphqlScalar {
  /** Makes the JSON for a value that a resolver returned. What it throws is an error of the server. */
  serialize?: (value: unknown) => unknown
  /** Checks a value of the client, and makes what the resolver gets. For a value in the variables. */
  parseValue?: (value: unknown) => unknown
  /** The same for a value that is written in the text of the query. Without it `parseValue` gets that value. */
  parseLiteral?: (node: ValueNode, variables?: { [name: string]: unknown } | null) => unknown
}

const stop = (reason: string): never => {
  throw new Error(`hinojs/graphql: ${reason}`)
}

/** Stops for an entry that would do nothing, or less than it looks. */
function checkEntry(schema: GraphQLSchema, name: string, given: GraphqlScalar): void {
  const type = schema.getType(name)
  if (!isScalarType(type)) {
    stop(`\`scalars\` names ${name}, and the schema has no scalar of its own with that name.`)
  }
  if (isScalarType(type) && isSpecifiedScalarType(type)) {
    stop(`\`scalars\` names ${name}, which is a scalar of GraphQL itself. Give yours another name.`)
  }
  const { serialize, parseValue, parseLiteral } = given
  if (!serialize && !parseValue && !parseLiteral) {
    stop(`\`scalars.${name}\` has no function. Give it \`serialize\`, \`parseValue\` or both.`)
  }
  if (parseLiteral && !parseValue) {
    stop(
      `\`scalars.${name}\` has \`parseLiteral\` alone, so a value in the variables would not be checked. Add \`parseValue\`.`,
    )
  }
}

/**
 * A copy of the schema whose scalars have the functions, or the schema itself when there are none. The schema
 * that was given is not changed.
 */
export function withScalars(
  schema: GraphQLSchema,
  scalars: Readonly<Record<string, GraphqlScalar>> | undefined,
): GraphQLSchema {
  const entries = Object.entries(scalars ?? {})
  if (entries.length === 0) return schema
  for (const [name, given] of entries) checkEntry(schema, name, given)

  // An extension that adds nothing makes GraphQL build every type anew, in the order that it had.
  const copy = extendSchema(
    schema,
    {
      kind: Kind.DOCUMENT,
      definitions: entries.map(([value]) => ({
        kind: Kind.SCALAR_TYPE_EXTENSION,
        name: { kind: Kind.NAME, value },
      })),
    },
    { assumeValidSDL: true },
  )
  for (const [name, given] of entries) {
    const type = copy.getType(name) as GraphQLScalarType
    type.extensionASTNodes = (schema.getType(name) as GraphQLScalarType).extensionASTNodes
    if (given.serialize) type.serialize = (value) => given.serialize!(value)
    if (!given.parseValue) continue
    type.parseValue = (value) => given.parseValue!(value)
    type.parseLiteral = (node, variables) =>
      given.parseLiteral
        ? given.parseLiteral(node, variables)
        : given.parseValue!(valueFromASTUntyped(node, variables))
  }
  readDefaults(copy, new Set(entries.flatMap(([name, { parseValue }]) => (parseValue ? [name] : []))))
  // At boot, so that no request pays for it.
  validateSchema(copy)
  return copy
}

/**
 * Reads the default values in the text of the schema again. `buildSchema` read them when the scalars had no
 * functions, so a resolver would get a text where the scalar makes a `Date`.
 */
function readDefaults(schema: GraphQLSchema, parsed: ReadonlySet<string>): void {
  const holds = (type: GraphQLInputType, seen = new Set<unknown>()): boolean => {
    const named = getNamedType(type)
    if (!isInputObjectType(named)) return parsed.has(named.name)
    if (seen.has(named)) return false
    seen.add(named)
    return Object.values(named.getFields()).some((field) => holds(field.type, seen))
  }
  const done = new Set<unknown>()
  type WithDefault = {
    type: GraphQLInputType
    defaultValue?: unknown
    astNode?: { defaultValue?: ValueNode } | null
  }
  const read = (where: string, one: WithDefault): void => {
    const named = getNamedType(one.type)
    // The fields of an input object first: their defaults become a part of this one.
    if (isInputObjectType(named) && !done.has(named)) {
      done.add(named)
      for (const field of Object.values(named.getFields())) read(`${named.name}.${field.name}`, field)
    }
    const node = one.astNode?.defaultValue
    if (!node || !holds(one.type)) return
    const value = valueFromAST(node, one.type)
    if (value === undefined)
      stop(`the default value of ${where} is not one that its scalar in \`scalars\` takes.`)
    one.defaultValue = value
  }

  for (const type of Object.values(schema.getTypeMap())) {
    if (isInputObjectType(type)) {
      for (const field of Object.values(type.getFields())) read(`${type.name}.${field.name}`, field)
    } else if (isObjectType(type) || isInterfaceType(type)) {
      for (const field of Object.values(type.getFields())) {
        for (const arg of field.args) read(`${type.name}.${field.name}(${arg.name})`, arg)
      }
    }
  }
  for (const directive of schema.getDirectives()) {
    for (const arg of directive.args) read(`@${directive.name}(${arg.name})`, arg)
  }
}

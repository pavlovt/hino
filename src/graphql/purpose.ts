import {
  GraphQLError,
  GraphQLInterfaceType,
  GraphQLList,
  type GraphQLNamedType,
  GraphQLNonNull,
  GraphQLObjectType,
  type GraphQLOutputType,
  GraphQLSchema,
  GraphQLUnionType,
  isAbstractType,
  isInterfaceType,
  isIntrospectionType,
  isListType,
  isNonNullType,
  isObjectType,
  isUnionType,
  validateSchema,
} from 'graphql'

// A `GraphQLError` that the application throws is a message for the client. GraphQL throws the same class
// itself while a query runs, for example "Int cannot represent non-integer value: ..." with the value that a
// resolver returned. So what the application's functions throw is noted here, and the rest is hidden.

const onPurpose = new WeakSet<GraphQLError>()

/** Whether a function of the application threw it, and not GraphQL. */
export const isOnPurpose = (error: unknown): boolean => error instanceof GraphQLError && onPurpose.has(error)

/** Notes an error that a function of the application threw. */
export function noted(error: unknown): unknown {
  if (error instanceof GraphQLError) onPurpose.add(error)
  return error
}

const rethrow = (error: unknown): never => {
  throw noted(error)
}

export const isPromise = <T>(value: T | Promise<T>): value is Promise<T> =>
  typeof (value as Promise<T> | null | undefined)?.then === 'function'

/** Notes the errors in what a function of the application returned: GraphQL takes an error for a throw. */
export function noteValue(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  if (value instanceof Error) return noted(value)
  if (isPromise(value)) return value.then(noteValue, rethrow)
  if (Array.isArray(value) && value.some((item) => item instanceof Error || isPromise(item))) {
    return value.map((item) => noteValue(item))
  }
  return value
}

/** The same function, whose errors are noted. */
function noting<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
  return function (this: unknown, ...args: A): R {
    try {
      return noteValue(run.apply(this, args)) as R
    } catch (error) {
      throw noted(error)
    }
  }
}

/**
 * The same schema with new object, interface and union types, everything in the order it had. That order
 * decides something: without a `resolveType`, the first possible type whose `isTypeOf` says yes is the
 * type of a value. So a copy may not sort, as `lexicographicSortSchema` does. The other types hold no
 * function of a resolver and no type that does, and stay the same objects.
 */
function copied(schema: GraphQLSchema): GraphQLSchema {
  const copies = new Map<string, GraphQLNamedType>()
  const named = <T extends GraphQLNamedType>(type: T): T => (copies.get(type.name) as T | undefined) ?? type
  const output = (type: GraphQLOutputType): GraphQLOutputType => {
    if (isListType(type)) return new GraphQLList(output(type.ofType))
    if (isNonNullType(type)) return new GraphQLNonNull(output(type.ofType) as typeof type.ofType)
    return named(type)
  }
  const fieldsOf = <F extends Record<string, { type: GraphQLOutputType }>>(fields: F): F =>
    Object.fromEntries(
      Object.entries(fields).map(([name, field]) => [name, { ...field, type: output(field.type) }]),
    ) as F

  for (const type of Object.values(schema.getTypeMap())) {
    if (isIntrospectionType(type)) continue
    if (isObjectType(type)) {
      const config = type.toConfig()
      copies.set(
        type.name,
        new GraphQLObjectType({
          ...config,
          interfaces: () => config.interfaces.map(named),
          fields: () => fieldsOf(config.fields),
        }),
      )
    } else if (isInterfaceType(type)) {
      const config = type.toConfig()
      copies.set(
        type.name,
        new GraphQLInterfaceType({
          ...config,
          interfaces: () => config.interfaces.map(named),
          fields: () => fieldsOf(config.fields),
        }),
      )
    } else if (isUnionType(type)) {
      const config = type.toConfig()
      copies.set(type.name, new GraphQLUnionType({ ...config, types: () => config.types.map(named) }))
    }
  }

  const config = schema.toConfig()
  return new GraphQLSchema({
    ...config,
    query: config.query && named(config.query),
    mutation: config.mutation && named(config.mutation),
    subscription: config.subscription && named(config.subscription),
    types: config.types.map(named),
  })
}

/**
 * The schema to run queries on. One with functions of its own is copied, and the functions of
 * the copy note their errors. The schema that was given is not changed.
 */
export function runnable(schema: GraphQLSchema): GraphQLSchema {
  const hasFunctions = Object.values(schema.getTypeMap()).some((type) => {
    if (isIntrospectionType(type)) return false
    if (isAbstractType(type)) return Boolean(type.resolveType)
    if (!isObjectType(type)) return false
    return (
      Boolean(type.isTypeOf) ||
      Object.values(type.getFields()).some((field) => field.resolve || field.subscribe)
    )
  })
  if (!hasFunctions) return schema

  const copy = copied(schema)
  for (const type of Object.values(copy.getTypeMap())) {
    // These are not copied: every schema has the same ones.
    if (isIntrospectionType(type)) continue
    if (isAbstractType(type)) {
      if (type.resolveType) type.resolveType = noting(type.resolveType)
    } else if (isObjectType(type)) {
      if (type.isTypeOf) type.isTypeOf = noting(type.isTypeOf)
      for (const field of Object.values(type.getFields())) {
        if (field.resolve) field.resolve = noting(field.resolve)
        if (field.subscribe) field.subscribe = noting(field.subscribe)
      }
    }
  }
  // At boot, so that no request pays for it: `execute` asks for it and keeps the result.
  validateSchema(copy)
  return copy
}

import { type GraphQLFieldResolver, GraphQLSchema, validateSchema, versionInfo } from 'graphql'
import type { Context } from 'hono'
import type { App } from '../app.js'
import { inject } from '../di/inject.js'
import { Scope } from '../di/tokens.js'
import type { Class } from '../metadata.js'

type FieldResolver = GraphQLFieldResolver<unknown, Context>

/** The resolvers that are methods of classes, by the name of the type and of the field. */
export type FieldTable = ReadonlyMap<string, ReadonlyMap<string, FieldResolver>>

/**
 * The `graphql` that the entry works with: this major version, from this minor one on. An older one leaves
 * out `hideSuggestions` without a word. The same as in `peerDependencies`.
 */
const MAJOR = 16
const MINOR = 15

export function assertVersion({ major, minor }: { major: number; minor: number }): void {
  if (major === MAJOR && minor >= MINOR) return
  throw new Error(
    `hinojs/graphql: graphql ${major}.${minor} is installed, and version ${MAJOR} is needed, from ` +
      `${MAJOR}.${MINOR} on. Install graphql@${MAJOR}.`,
  )
}

/** Stops the boot for a schema that no query could run on, with the reason. */
export function assertSchema(schema: unknown): asserts schema is GraphQLSchema {
  assertVersion(versionInfo)
  if (!(schema instanceof GraphQLSchema)) {
    if (Object.prototype.toString.call(schema) === '[object GraphQLSchema]') {
      throw new Error(
        'hinojs/graphql: `schema` was made by another copy of the package `graphql` than the one that Hino ' +
          'loaded, and the two do not work together. `pnpm why graphql` (or `npm ls graphql`) shows the ' +
          'copies. In Vitest there are two of one version: see "Testing" in docs/graphql.md.',
      )
    }
    throw new Error('hinojs/graphql: `schema` is not a GraphQLSchema. Make one with `buildSchema(text)`.')
  }
  const wrong = validateSchema(schema)
  if (wrong.length > 0) {
    throw new Error(
      `hinojs/graphql: the schema is not valid:\n${wrong.map(({ message }) => `  ${message}`).join('\n')}`,
    )
  }
}

/** The instance of a class of `resolvers`. */
function instanceOf(cls: Class, app: App): Record<string, unknown> {
  const scope = app.container.scopeOf(cls)
  if (scope !== undefined && scope !== Scope.DEFAULT) {
    throw new Error(
      `hinojs/graphql: ${cls.name} is in \`resolvers\`, and its scope is ${scope}. Resolvers are collected ` +
        'once, at boot, so the class must be a singleton. It reaches a request-scoped service with ' +
        '`app.resolve(Token, c)`, where `app` is `inject(App)`.',
    )
  }
  return inject(cls) as Record<string, unknown>
}

/**
 * Finds the methods that answer the fields of `Query`, `Mutation` and `Subscription`. The schema is not
 * changed: GraphQL asks the table for each field that has no `resolve`. Stops the boot for a field that
 * nobody answers, or that two do.
 */
export function collectFields(schema: GraphQLSchema, resolvers: readonly Class[], app: App): FieldTable {
  const roots = (
    [
      ['Query', schema.getQueryType()],
      ['Mutation', schema.getMutationType()],
      ['Subscription', schema.getSubscriptionType()],
    ] as const
  ).flatMap(([kind, type]) => (type ? [{ kind, type, fields: type.getFields() }] : []))
  const table = new Map<string, Map<string, FieldResolver>>()
  const answeredBy = new Map<string, Class>()

  for (const cls of new Set(resolvers)) {
    const instance = instanceOf(cls, app)
    for (const name of new Set(roots.flatMap(({ fields }) => Object.keys(fields)))) {
      const value = instance[name]
      // `toString` and `constructor` are names that a field may have, and every object has them.
      if (typeof value !== 'function' || name === 'constructor') continue
      if (value === Reflect.get(Object.prototype, name)) continue
      const [root, second] = roots.filter(({ fields }) => Object.hasOwn(fields, name))
      if (!root) continue
      if (second) {
        throw new Error(
          `hinojs/graphql: ${cls.name}.${name} may answer ${root.type.name}.${name} or ` +
            `${second.type.name}.${name}, and nothing says which. Rename one of the two fields in the schema.`,
        )
      }
      const place = `${root.type.name}.${name}`
      const first = answeredBy.get(place)
      if (first) {
        throw new Error(
          `hinojs/graphql: ${first.name}.${name} and ${cls.name}.${name} both answer ${place}. Remove one.`,
        )
      }
      const field = root.fields[name]!
      if (root.kind === 'Subscription' ? field.subscribe : field.resolve) {
        throw new Error(
          `hinojs/graphql: ${place} has a resolver of its own in the schema, so ${cls.name}.${name} would ` +
            'never run. Remove one of them.',
        )
      }
      answeredBy.set(place, cls)
      // The method of a subscription gives the events and not the value of the field, so it is not here.
      if (root.kind === 'Subscription') continue
      const fields = table.get(root.type.name) ?? new Map<string, FieldResolver>()
      table.set(root.type.name, fields)
      // By its name at each call, so that a test can put a spy in its place.
      const methods = instance as Record<string, (args: unknown, c: Context, info: unknown) => unknown>
      fields.set(name, (_source, args, c, info) => methods[name]!(args, c, info))
    }
  }

  const open = roots.flatMap(({ kind, type, fields }) =>
    Object.values(fields)
      .filter((field) => !(kind === 'Subscription' ? field.subscribe : field.resolve))
      .map((field) => `${type.name}.${field.name}`)
      .filter((place) => !answeredBy.has(place)),
  )
  if (open.length > 0) {
    throw new Error(
      `hinojs/graphql: nothing answers these fields, so each would be null:\n${open.map((place) => `  ${place}`).join('\n')}\n` +
        'Add a method with the name of the field to a class in `resolvers`.',
    )
  }
  return table
}

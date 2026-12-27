import { GraphQLSchema, validateSchema, versionInfo } from 'graphql'
import type { App } from '../app.js'
import { inject } from '../di/inject.js'
import { Scope } from '../di/tokens.js'
import type { Access } from '../http/router.js'
import { type Class, getClassMeta } from '../metadata.js'
import { RESOLVER } from './decorators.js'
import {
  type Answered,
  assertResolver,
  behindGuards,
  decoratedFields,
  type FieldResolver,
  type FieldRow,
  guardFields,
} from './fields.js'
import type { GraphqlOptions } from './index.js'

/** The resolvers that are methods of classes, by the name of the type and of the field. */
export type FieldTable = ReadonlyMap<string, ReadonlyMap<string, FieldResolver>>

/** The methods that give the events of a subscription, by the name of its field. */
export type EventSources = ReadonlyMap<string, { readonly row: FieldRow; readonly resolver: FieldResolver }>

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
function instanceOf(cls: Class, app: App): Record<string | symbol, unknown> {
  const scope = app.container.scopeOf(cls)
  if (scope !== undefined && scope !== Scope.DEFAULT) {
    throw new Error(
      `hinojs/graphql: ${cls.name} is in \`resolvers\`, and its scope is ${scope}. Resolvers are collected ` +
        'once, at boot, so the class must be a singleton. It reaches a request-scoped service with ' +
        '`app.resolve(Token, c)`, where `app` is `inject(App)`.',
    )
  }
  return inject(cls) as Record<string | symbol, unknown>
}

/** What a class without `@Resolver()` says about who may ask for its fields: nothing. */
const NOTHING_SAID: Access = { guards: [], metadata: new Map(), public: false }

/**
 * Finds the methods that answer fields: in a `@Resolver()` class those with a decorator, in any other those
 * with the name of a field of `Query`, `Mutation` or `Subscription`. The schema is not changed: GraphQL asks
 * the table for each field that has no `resolve`. Stops the boot for a field that nobody answers, or that two do.
 */
export function collectFields(
  schema: GraphQLSchema,
  options: GraphqlOptions,
  app: App,
): { table: FieldTable; sources: EventSources } {
  const roots = (
    [
      ['Query', schema.getQueryType()],
      ['Mutation', schema.getMutationType()],
      ['Subscription', schema.getSubscriptionType()],
    ] as const
  ).flatMap(([kind, type]) => (type ? [{ kind, type, fields: type.getFields() }] : []))
  const answeredBy = new Map<string, Answered>()
  const answers = new Map<Answered, { handler: Function; resolver: FieldResolver }>()

  const add = (one: Answered, instance: Record<string | symbol, unknown>) => {
    const { kind, type, field, cls, member } = one
    const place = `${type.name}.${field.name}`
    const where = `${cls.name}.${String(member)}`
    const first = answeredBy.get(place)
    if (first) {
      throw new Error(
        `hinojs/graphql: ${first.cls.name}.${String(first.member)} and ${where} both answer ${place}. Remove one.`,
      )
    }
    if (kind === 'Subscription' ? field.subscribe : field.resolve) {
      throw new Error(
        `hinojs/graphql: ${place} has a resolver of its own in the schema, so ${where} would ` +
          'never run. Remove one of them.',
      )
    }
    answeredBy.set(place, one)
    // By its name at each call, so that a test can put a spy in its place.
    const methods = instance as Record<string | symbol, (...args: unknown[]) => unknown>
    answers.set(one, {
      handler: cls.prototype?.[member] ?? (instance[member] as Function),
      resolver:
        kind === 'field'
          ? (source, args, c, info) => methods[member]!(source, args, c, info)
          : (_source, args, c, info) => methods[member]!(args, c, info),
    })
  }

  for (const cls of new Set(options.resolvers)) {
    assertResolver(cls)
    if (getClassMeta(cls, RESOLVER)) {
      const fields = decoratedFields(cls, schema)
      const instance = instanceOf(cls, app)
      app._fieldClasses.add(cls)
      for (const one of fields) add(one, instance)
      continue
    }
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
      const { kind, type, fields } = root
      add({ kind, type, field: fields[name]!, cls, member: name, access: NOTHING_SAID }, instance)
    }
  }

  const others = roots.flatMap(({ kind, type, fields }) =>
    Object.values(fields)
      .filter((field) => !answeredBy.has(`${type.name}.${field.name}`))
      .map((field) => ({ type, field, own: kind === 'Subscription' ? field.subscribe : field.resolve })),
  )
  const open = others.filter(({ own }) => !own).map(({ type, field }) => `${type.name}.${field.name}`)
  if (open.length > 0) {
    throw new Error(
      `hinojs/graphql: nothing answers these fields, so each would be null:\n${open.map((place) => `  ${place}`).join('\n')}\n` +
        'Add a method with the name of the field to a class in `resolvers`, or one with `@Query()` or ' +
        '`@Mutation()` to a `@Resolver()` class.',
    )
  }

  const rows = guardFields(
    answers,
    others.map(({ type, field }) => [type, field] as const),
    options,
    app,
  )
  const table = new Map<string, Map<string, FieldResolver>>()
  const sources = new Map<string, { row: FieldRow; resolver: FieldResolver }>()
  for (const [one, { resolver }] of answers) {
    const fields = table.get(one.type.name) ?? new Map<string, FieldResolver>()
    table.set(one.type.name, fields)
    const row = rows.get(one)!
    if (one.kind === 'Subscription') {
      sources.set(one.field.name, { row, resolver })
      // GraphQL asks for the field with each event as its source, and what the method yields is the value.
      fields.set(one.field.name, (source) => source)
    } else fields.set(one.field.name, behindGuards(row, resolver))
  }
  return { table, sources }
}

import {
  type GraphQLField,
  type GraphQLFieldResolver,
  type GraphQLObjectType,
  type GraphQLSchema,
  isAbstractType,
  isNonNullType,
  isObjectType,
} from 'graphql'
import type { Context } from 'hono'
import type { App } from '../app.js'
import { BODY_LIMIT, CONTROLLER, MIDDLEWARE, ROLES_KEY } from '../http/decorators.js'
import { ForbiddenException } from '../http/exceptions.js'
import { ExecutionContext, type GuardLike, READS_NO_ROLES, SENDER_GUARDS } from '../http/guards.js'
import {
  type Access,
  aboutRoutes,
  accessOf,
  classAccess,
  compileGuard,
  placeRoute,
  type RouteInfo,
} from '../http/router.js'
import {
  type Class,
  classLevels,
  createMetaKey,
  getClassMeta,
  getMembersWith,
  memberLevels,
} from '../metadata.js'
import { FIELD, type FieldDefinition, RESOLVER, writtenAs } from './decorators.js'
import type { GraphqlOptions } from './index.js'
import { endpointOf } from './page.js'

export type FieldResolver = GraphQLFieldResolver<unknown, Context>

/** A field and who may ask for it: a row of {@link graphqlFields}. */
export interface GraphqlFieldInfo {
  /** The option `path` of its `graphql()`. */
  readonly endpoint: string
  /** The type that has the field: `Query`, `Book`. */
  readonly type: string
  readonly name: string
  /** `undefined` for a field with a `resolve` of its own in the schema. */
  readonly resolver: Class | undefined
  readonly handlerName: string | undefined
  /** `fieldGuards`, those of the class, those of the method. The guards of the endpoint are in `app.mounts()`. */
  readonly guards: readonly GuardLike[]
  /** Whether it has `@Public()`. */
  readonly public: boolean
  /** False when a refusal of the field takes the object around it from the answer. */
  readonly nullable: boolean
}

/** A field that a method answers. */
export interface Answered {
  readonly kind: FieldDefinition['kind']
  readonly type: GraphQLObjectType
  readonly field: GraphQLField<unknown, unknown>
  readonly cls: Class
  readonly member: string | symbol
  readonly access: Access
}

/** A field as the endpoint keeps it. */
export interface FieldRow {
  readonly info: GraphqlFieldInfo
  /** Runs the guards, and rejects when one refuses. `undefined` for a field without any. */
  readonly ask: ((c: Context) => Promise<void>) | undefined
}

const whereOf = ({ cls, member }: Answered): string => `${cls.name}.${String(member)}`

const rootTypeOf = (schema: GraphQLSchema, kind: 'Query' | 'Mutation' | 'Subscription') =>
  ({
    Query: schema.getQueryType(),
    Mutation: schema.getMutationType(),
    Subscription: schema.getSubscriptionType(),
  })[kind]

/** Stops the boot for a class whose decorators would be ignored: it is a controller, or has no `@Resolver()`. */
export function assertResolver(cls: Class): void {
  if (getClassMeta(cls, CONTROLLER)) {
    throw new Error(
      `hinojs/graphql: ${cls.name} is in \`resolvers\` and has @Controller(). The methods of the two get ` +
        'different arguments: write a class for each, and share a service.',
    )
  }
  if (getClassMeta(cls, RESOLVER)) return
  const places = classLevels(cls).flatMap(({ own, members }) => [
    [cls.name, own] as const,
    ...[...members].map(([name, member]) => [`${cls.name}.${String(name)}`, member] as const),
  ])
  for (const [where, place] of places) {
    const field = place.get(FIELD) as FieldDefinition | undefined
    const decorator = field ? writtenAs(field.kind) : aboutRoutes(place)
    if (!decorator) continue
    throw new Error(
      `hinojs/graphql: ${where} has ${decorator}, and ${cls.name} has no @Resolver(), so it would do nothing. ` +
        'Add `@Resolver()` to the class, and `@Query()` or `@Mutation()` to each method that answers a field.',
    )
  }
}

/** The type that a class names in `@Resolver('Type')`. */
function typeOf(cls: Class, name: string, schema: GraphQLSchema): GraphQLObjectType {
  const wrong = (why: string) => new Error(`hinojs/graphql: ${cls.name} has @Resolver('${name}'), and ${why}`)
  const type = schema.getType(name)
  if (!type) throw wrong('the schema has no such type.')
  if (isAbstractType(type)) {
    throw wrong(
      `${name} is an interface or a union. GraphQL asks the object type: write the method in a base class, and ` +
        'a `@Resolver()` class for each type.',
    )
  }
  if (!isObjectType(type)) throw wrong('that type has no fields to answer.')
  for (const kind of ['Query', 'Mutation', 'Subscription'] as const) {
    if (type !== rootTypeOf(schema, kind)) continue
    throw wrong(`its fields are answered with ${writtenAs(kind)}, in a class with \`@Resolver()\`.`)
  }
  return type
}

/** What the decorators of a `@Resolver()` class say, checked against the schema. */
export function decoratedFields(cls: Class, schema: GraphQLSchema): Answered[] {
  const name = getClassMeta(cls, RESOLVER)?.type
  const own = name === undefined ? undefined : typeOf(cls, name, schema)
  const members = getMembersWith(cls, FIELD)
  if (members.length === 0) {
    throw new Error(
      `hinojs/graphql: ${cls.name} has @Resolver() and no method with \`@Query()\`, \`@Mutation()\` or ` +
        '`@ResolveField()`, so it answers nothing. A method is not found by its name in such a class.',
    )
  }
  const whole = classAccess(cls)
  return members.map(([member, definition]) => {
    const { kind } = definition
    const where = `hinojs/graphql: ${cls.name}.${String(member)} has ${writtenAs(kind)}`
    const type = kind === 'field' ? own : rootTypeOf(schema, kind)
    if (!type) {
      throw new Error(
        kind === 'field'
          ? `${where}, and nothing says of which type. Name it on the class: \`@Resolver('Book')\`.`
          : `${where}, and the schema has no ${kind} type.`,
      )
    }
    const fields = type.getFields()
    const wanted = definition.name ?? String(member)
    if (!Object.hasOwn(fields, wanted)) {
      const names = Object.keys(fields)
      const list = `${names.slice(0, 10).join(', ')}${names.length > 10 ? ', ...' : ''}`
      throw new Error(`${where}, and ${type.name} has no field ${wanted}. It has ${list}.`)
    }
    return { kind, type, field: fields[wanted]!, cls, member, access: accessOf(cls, member, whole) }
  })
}

/** The decorators that are about a whole request or answer. By their names, as the core does for its plugins. */
const NOT_FOR_A_FIELD = [
  [
    MIDDLEWARE,
    '@Use()',
    'middleware wraps a request and its answer, and a field is a part of one. Put it in `middleware` of the ' +
      'app, or do the work in the method',
  ],
  [
    createMetaKey<unknown>('rateLimit'),
    '@RateLimit()',
    'the limit counts requests. Limit the endpoint, and bound a query with `cost`',
  ],
  [
    createMetaKey<unknown>('idempotent'),
    '@Idempotent()',
    'it keeps and replays a whole HTTP answer, and a field is a part of one',
  ],
  [BODY_LIMIT, '@BodyLimit()', 'the body is that of the endpoint, which has the option `bodyLimit`'],
] as const

/** Stops the boot for a field that would have less in front of it than its decorators say. */
function assertAccess(one: Answered, guards: readonly GuardLike[], open: boolean): void {
  const { cls, member, access } = one
  const where = whereOf(one)
  const levels = [
    ...classLevels(cls).map(({ own }) => [cls.name, own] as const),
    ...memberLevels(cls, member).map((level) => [where, level] as const),
  ]
  for (const [place, level] of levels) {
    for (const [key, decorator, why] of NOT_FOR_A_FIELD) {
      if (level.has(key)) throw new Error(`hinojs/graphql: ${place} has ${decorator}, but ${why}.`)
    }
  }
  if (access.guards.some((guard) => SENDER_GUARDS.has(guard))) throw signed(where)
  if (access.public && !open) {
    throw new Error(
      `hinojs/graphql: ${where} is @Public(), but the guards of the endpoint have run already, so the field ` +
        'would not be open. Set `public: true` in graphql() and list the guards in `fieldGuards`.',
    )
  }
  if (
    !access.public &&
    access.metadata.has(ROLES_KEY) &&
    guards.every((guard) => READS_NO_ROLES.has(guard))
  ) {
    const place =
      one.kind === 'field'
        ? '`@UseGuards()` of the class or the method, since `fieldGuards` run only for the fields of Query, ' +
          'Mutation and Subscription'
        : '`fieldGuards` of graphql(), or to `@UseGuards()` of the class or the method'
    throw new Error(
      `hinojs/graphql: ${where} has @Roles(), and no guard of the field reads them, so they would not be ` +
        `checked. The guards of the endpoint do not see them. Add RolesGuard to ${place}.`,
    )
  }
}

const signed = (where: string): Error =>
  new Error(
    `hinojs/graphql: ${where} has a webhookSignature(), which signs the body of a request, and a field is a ` +
      'part of one. Receive the webhook in a controller.',
  )

/** What runs the guards of a field for a request. */
function compileAsk(
  one: Answered,
  guards: readonly GuardLike[],
  handler: Function,
  endpoint: string,
  app: App,
): (c: Context) => Promise<void> {
  const compiled = guards.map((guard) => compileGuard(guard, app.container))
  const field = Object.freeze({ type: one.type.name, name: one.field.name })
  // Made with the first request: the app's prefix is known once the endpoint is mounted.
  let route: RouteInfo | undefined
  const routeOf = (): RouteInfo => ({
    ...placeRoute(endpointOf(app, endpoint), one.cls, guards, String(one.member), one.access.metadata),
    method: 'POST',
    handler,
  })
  return async (c) => {
    route ??= routeOf()
    const context = new ExecutionContext(c, route, (token, each) => app.resolve(token, each), field)
    for (const guard of compiled) {
      if (!(await guard(context))) throw new ForbiddenException()
    }
  }
}

/** The rows of all endpoints of an app. */
const ROWS = new WeakMap<App, FieldRow[]>()

/**
 * The fields of `Query`, `Mutation` and `Subscription` of every endpoint, and those that `@ResolveField()`
 * answers, each with its guards: for a test that says who may ask for what, as `app.routes()` is for routes.
 */
export const graphqlFields = (app: App): readonly GraphqlFieldInfo[] =>
  (ROWS.get(app) ?? []).map(({ info }) => info)

/** What to do about fields without a guard: not each of them can have a decorator. */
function remediesFor(open: readonly GraphqlFieldInfo[]): string {
  const namesOf = (some: readonly GraphqlFieldInfo[]) =>
    some.map(({ type, name }) => `${type}.${name}`).join(', ')
  const inSchema = open.filter(({ resolver }) => !resolver)
  const plain = open.filter(({ resolver }) => resolver && !getClassMeta(resolver, RESOLVER))
  const decorated = open.filter(({ resolver }) => resolver && getClassMeta(resolver, RESOLVER))
  return [
    decorated.length > 0 &&
      `Add \`@UseGuards()\` or \`@Public()\` to ${namesOf(decorated)}, or list guards in \`fieldGuards\`.`,
    plain.length > 0 &&
      `The class of ${namesOf(plain)} has no @Resolver(), so it can have neither: list guards in ` +
        '`fieldGuards`, or make it a `@Resolver()` class.',
    inSchema.length > 0 &&
      `The schema itself resolves ${namesOf(inSchema)}, which nothing here can guard: move it to a ` +
        '`@Resolver()` class.',
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Makes the rows of an endpoint, one for each answered field, and stops the boot for a field that would be more
 * open than it looks. `unanswered` are the root fields that have a `resolve` of their own.
 */
export function guardFields(
  answered: ReadonlyMap<Answered, { readonly handler: Function }>,
  unanswered: ReadonlyArray<readonly [type: GraphQLObjectType, field: GraphQLField<unknown, unknown>]>,
  options: GraphqlOptions,
  app: App,
): ReadonlyMap<Answered, FieldRow> {
  const endpoint = options.path ?? 'graphql'
  const fieldGuards = options.fieldGuards ?? []
  if (fieldGuards.some((guard) => SENDER_GUARDS.has(guard))) throw signed('`fieldGuards`')
  const [unguarded] = unanswered
  if (fieldGuards.length > 0 && unguarded) {
    throw new Error(
      `hinojs/graphql: ${unguarded[0].name}.${unguarded[1].name} has a resolver of its own in the schema, which ` +
        '`fieldGuards` cannot guard. Move it to a class in `resolvers`.',
    )
  }

  const infoOf = (type: GraphQLObjectType, field: GraphQLField<unknown, unknown>) => ({
    endpoint,
    type: type.name,
    name: field.name,
    nullable: !isNonNullType(field.type),
  })
  const rows = new Map<Answered, FieldRow>()
  for (const [one, { handler }] of answered) {
    const { access } = one
    const root = one.kind !== 'field'
    const guards = access.public ? [] : [...(root ? fieldGuards : []), ...access.guards]
    assertAccess(one, guards, options.public === true)
    rows.set(one, {
      info: {
        ...infoOf(one.type, one.field),
        resolver: one.cls,
        handlerName: String(one.member),
        guards,
        public: access.public,
      },
      ask: guards.length === 0 ? undefined : compileAsk(one, guards, handler, endpoint, app),
    })
  }
  const others = unanswered.map(
    ([type, field]): FieldRow => ({
      info: {
        ...infoOf(type, field),
        resolver: undefined,
        handlerName: undefined,
        guards: [],
        public: false,
      },
      ask: undefined,
    }),
  )

  const roots = [...answered.keys()].filter(({ kind }) => kind !== 'field').map((one) => rows.get(one)!)
  // Without a `@Resolver()` class nothing could say `@Public()`, and `public: true` is the word for all fields.
  const decorated = [...answered.keys()].some(({ cls }) => getClassMeta(cls, RESOLVER))
  if (app._requireGuards && options.public === true && decorated) {
    const open = [...roots, ...others]
      .map(({ info }) => info)
      .filter((info) => !info.public && info.guards.length === 0)
    if (open.length > 0) {
      throw new Error(
        'hinojs/graphql: `requireGuards` is on, the endpoint is `public: true`, and these fields have neither ' +
          `a guard nor @Public():\n${open.map((info) => `  ${info.type}.${info.name}`).join('\n')}\n` +
          remediesFor(open),
      )
    }
  }
  ROWS.set(app, [...(ROWS.get(app) ?? []), ...rows.values(), ...others])
  return rows
}

const asked = new WeakMap<object, Map<FieldRow, true | Promise<void>>>()

/**
 * Runs the guards of a field, once for each `key` however often the field is asked for: 1,000 rows wait
 * for one answer, and a refusal is one for all of them. `true` at once when they have passed already.
 * A mutation asks them again for each of its root fields: see {@link forgetGuards}.
 */
export function guardField(row: FieldRow, c: Context, key: object = c): true | Promise<void> {
  if (!row.ask) return true
  let states = asked.get(key)
  if (!states) {
    states = new Map()
    asked.set(key, states)
  }
  const known = states.get(row)
  if (known) return known
  const asking = row.ask(c).then(() => {
    states.set(row, true)
  })
  states.set(row, asking)
  return asking
}

/**
 * The guards of the fields are asked again from here on. The answers are dropped and not emptied: a guard that is
 * still running for the field before writes its answer to those, and not to the new ones.
 */
export const forgetGuards = (c: Context): void => void asked.delete(c)

/** The resolver behind the guards of its field. One without guards stays as it is. */
export function behindGuards(row: FieldRow, resolver: FieldResolver): FieldResolver {
  if (!row.ask) return resolver
  return (source, args, c, info) => {
    const state = guardField(row, c)
    return state === true
      ? resolver(source, args, c, info)
      : state.then(() => resolver(source, args, c, info))
  }
}

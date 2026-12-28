import type { StandardSchemaV1 } from '@standard-schema/spec'
import { Hono, type MiddlewareHandler } from 'hono'
import { App, type InnerMount, type Plugin } from '../app.js'
import { inject } from '../di/inject.js'
import type { ClassOrMethodDecorator, MethodDecorator } from '../http/decorators.js'
import type { GuardLike } from '../http/guards.js'
import { segmentsOf } from '../http/pinned.js'
import { type InnerRoute, type RouteInfo, versionsFirst } from '../http/router.js'
import {
  type Class,
  createMetaKey,
  getClassMeta,
  getMemberMeta,
  type MemberContext,
  type MetaKey,
  updateClassMeta,
  updateMemberMeta,
} from '../metadata.js'

type JsonSchema = Record<string, unknown>
type SecurityRequirement = Record<string, string[]>

export interface ApiOperationOptions {
  summary?: string
  description?: string
  /** Default: `ControllerName_method`. */
  operationId?: string
  deprecated?: boolean
}

export interface ApiResponseOptions {
  status: number | 'default'
  description?: string
  /** A Standard Schema, or a JSON Schema object. */
  schema?: StandardSchemaV1 | JsonSchema
  /** Default `application/json`. */
  contentType?: string
}

export interface ApiBodyOptions {
  description?: string
  /** A Standard Schema, or a JSON Schema object. It describes the body, and checks nothing. */
  schema: StandardSchemaV1 | JsonSchema
  /** Default `multipart/form-data` for a schema with a file in it, else `application/json`. */
  contentType?: string
  /** Default `true`. */
  required?: boolean
}

const TAGS = createMetaKey<string[]>('openapi.tags')
const OPERATION = createMetaKey<ApiOperationOptions>('openapi.operation')
const RESPONSES = createMetaKey<ApiResponseOptions[]>('openapi.responses')
const SECURITY = createMetaKey<SecurityRequirement[]>('openapi.security')
const BODY = createMetaKey<ApiBodyOptions>('openapi.body')
const EXCLUDE = createMetaKey<boolean>('openapi.exclude')

type Target = ClassDecoratorContext | ClassMethodDecoratorContext

function classOrMethod<T>(key: MetaKey<T>, change: (current: T | undefined) => T): ClassOrMethodDecorator {
  return ((_value: unknown, context: Target) => {
    if (context.kind === 'class') updateClassMeta(context, key, change)
    else updateMemberMeta(context as MemberContext, key, change)
  }) as ClassOrMethodDecorator
}

/** Groups operations. On a controller and on a route, both sets apply. Default: the controller's name. */
export function ApiTags(...tags: string[]): ClassOrMethodDecorator {
  return classOrMethod(TAGS, (current = []) => [...tags, ...current])
}

/** Describes one operation. */
export function ApiOperation(options: ApiOperationOptions): MethodDecorator {
  return (_value, context) => updateMemberMeta(context as MemberContext, OPERATION, () => options)
}

/** Documents a response that the schemas do not describe, such as a `404`. On a controller it applies to every route. */
export function ApiResponse(options: ApiResponseOptions): ClassOrMethodDecorator {
  return classOrMethod(RESPONSES, (current = []) => [options, ...current])
}

/**
 * Describes the body of a route that reads it by itself and so has no `body` schema, such as
 * one that streams an upload. It takes the place of a `body` schema in the document.
 */
export function ApiBody(options: ApiBodyOptions): MethodDecorator {
  return (_value, context) => updateMemberMeta(context as MemberContext, BODY, () => options)
}

/** The security requirement of a route or controller, by scheme name: `@ApiSecurity('bearer')`. */
export function ApiSecurity(scheme: string, scopes: string[] = []): ClassOrMethodDecorator {
  return classOrMethod(SECURITY, (current = []) => [{ [scheme]: scopes }, ...current])
}

/** Leaves one route out of the document. */
export function ApiExcludeEndpoint(): MethodDecorator {
  return (_value, context) => updateMemberMeta(context as MemberContext, EXCLUDE, () => true)
}

/** Leaves every route of a controller out of the document. */
export function ApiExcludeController() {
  return <T extends abstract new (...args: any[]) => unknown>(
    _value: T,
    context: ClassDecoratorContext<T>,
  ): void => updateClassMeta(context, EXCLUDE, () => true)
}

export interface OpenApiOptions {
  info: { title: string; version: string; description?: string; [key: string]: unknown }
  servers?: Array<{ url: string; description?: string }>
  /** Descriptions for tags. Tags that routes use are added automatically. */
  tags?: Array<{ name: string; description?: string }>
  /** `components.securitySchemes`, for example `{ bearer: { type: 'http', scheme: 'bearer' } }`. */
  securitySchemes?: Record<string, JsonSchema>
  /** The requirement for routes that have guards, unless `@ApiSecurity` says otherwise. Public routes get none. */
  security?: SecurityRequirement[]
  /**
   * Converts a schema whose library does not implement Standard JSON Schema.
   * Return `undefined` for a schema you cannot convert.
   */
  toJsonSchema?: (schema: StandardSchemaV1, direction: 'input' | 'output') => JsonSchema | undefined
  /**
   * Called for each route part that could not be converted, with the reason when the schema's
   * library gave one. Such a part is documented as "any value".
   */
  onUnconverted?: (where: string, reason?: string) => void
  /**
   * Only the routes of this API version, and the routes without a version. With header or
   * media-type versioning two versions of a route share a path and a method, which one
   * document cannot hold, so each version gets a document of its own.
   */
  apiVersion?: string
}

export interface OpenApiDocument {
  openapi: '3.1.0'
  info: OpenApiOptions['info']
  servers?: OpenApiOptions['servers']
  tags?: Array<{ name: string; description?: string }>
  paths: Record<string, Record<string, Record<string, unknown>>>
  components: { schemas: Record<string, JsonSchema>; securitySchemes?: Record<string, JsonSchema> }
}

const PROBLEM: JsonSchema = {
  type: 'object',
  description: 'RFC 9457 problem details',
  properties: {
    type: { type: 'string' },
    title: { type: 'string' },
    status: { type: 'integer' },
    detail: { type: 'string' },
  },
  required: ['type', 'title', 'status'],
}

const VALIDATION_PROBLEM: JsonSchema = {
  allOf: [
    { $ref: '#/components/schemas/Problem' },
    {
      type: 'object',
      properties: {
        errors: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              in: { type: 'string', enum: ['params', 'query', 'headers', 'cookies', 'body'] },
              path: { type: 'string' },
              message: { type: 'string' },
            },
            required: ['in', 'path', 'message'],
          },
        },
      },
      required: ['errors'],
    },
  ],
}

const problem = (description: string, schema = 'Problem') => ({
  description,
  content: { 'application/problem+json': { schema: { $ref: `#/components/schemas/${schema}` } } },
})

/** Hono path syntax to OpenAPI: `/users/:id{[0-9]+}/files/*` becomes `/users/{id}/files/{path}`. */
function toOpenApiPath(path: string): { path: string; params: string[] } {
  let out = ''
  const params: string[] = []
  for (let i = 0; i < path.length; i++) {
    const char = path[i]!
    // Anywhere else it is a text: `/items:batchGet`.
    if (char === ':' && path[i - 1] === '/') {
      let end = i + 1
      while (end < path.length && /[\w-]/.test(path[end]!)) end++
      const name = path.slice(i + 1, end)
      if (path[end] === '{') {
        let depth = 0
        do {
          if (path[end] === '{') depth++
          else if (path[end] === '}') depth--
          end++
        } while (end < path.length && depth > 0)
      }
      if (path[end] === '?') end++
      params.push(name)
      out += `{${name}}`
      i = end - 1
    } else if (char === '*') {
      params.push('path')
      out += '{path}'
    } else {
      out += char
    }
  }
  return { path: out, params }
}

/** Whether a body schema takes a request without a body, so that the body is optional. */
function acceptsNothing(schema: StandardSchemaV1): boolean {
  try {
    const result = schema['~standard'].validate(undefined)
    if (result instanceof Promise) {
      result.catch(() => {})
      return false
    }
    return !result.issues
  } catch {
    return false
  }
}

/**
 * The fields of an object schema that are files, `z.file()` or a list of them, each with the
 * types it takes. Empty when the schema does not say which.
 */
function filesOf(schema: JsonSchema, components: Record<string, JsonSchema>): Map<string, string[]> {
  const resolve = (value: unknown, above: readonly unknown[] = []): JsonSchema | undefined => {
    if (typeof value !== 'object' || value === null || above.includes(value)) return undefined
    const ref = (value as JsonSchema).$ref
    if (typeof ref !== 'string') return value as JsonSchema
    // A shared definition, or a part of one: `User/properties/id`.
    const [name, ...rest] = ref.replace('#/components/schemas/', '').split('/')
    let found: unknown = components[name!]
    for (const key of rest) {
      const part = key.replaceAll('~1', '/').replaceAll('~0', '~')
      found = typeof found === 'object' && found !== null ? (found as JsonSchema)[part] : undefined
    }
    return resolve(found, [...above, value])
  }
  const branches = (field: JsonSchema) =>
    [field.anyOf, field.oneOf, field.allOf].flatMap((list) => list ?? []) as unknown[]
  /** The types of a field that is a file, or `undefined` for any other field. */
  const typesOf = (value: unknown, above = new Set<JsonSchema>()): string[] | undefined => {
    const field = resolve(value)
    // A schema that holds itself, as a list of lists does, says nothing more the second time.
    if (!field || above.has(field)) return undefined
    const within = new Set(above).add(field)
    if (field.type === 'array') return typesOf(field.items, within)
    if (field.format === 'binary' || field.contentEncoding === 'binary') {
      return [field, ...branches(field)].flatMap(
        (part) => ((part as JsonSchema).contentMediaType as string | undefined) ?? [],
      )
    }
    // `z.file().nullable()`, `z.file().or(z.array(z.file()))`.
    const files = branches(field).flatMap((branch) => {
      const types = typesOf(branch, within)
      return types ? [types] : []
    })
    return files.length > 0 ? files.flat() : undefined
  }
  const files = new Map<string, string[]>()
  const seen = new Set<JsonSchema>()
  const collect = (value: unknown) => {
    const object = resolve(value)
    if (!object || seen.has(object)) return
    seen.add(object)
    for (const [name, field] of Object.entries(object.properties ?? {})) {
      const types = typesOf(field)
      if (types) files.set(name, [...new Set([...(files.get(name) ?? []), ...types])])
    }
    // `z.object({ … }).and(Named)`: the fields of all of them.
    for (const part of (object.allOf ?? []) as unknown[]) collect(part)
  }
  collect(schema)
  return files
}

/** The `content` of a request body. A file is no part of JSON: a body with one is a form, and only that. */
function contentOf(schema: JsonSchema, components: Record<string, JsonSchema>, contentType?: string) {
  const files = filesOf(schema, components)
  const type = contentType ?? (files.size > 0 ? 'multipart/form-data' : 'application/json')
  const encoding = Object.fromEntries(
    [...files].flatMap(([name, types]) => (types.length ? [[name, { contentType: types.join(', ') }]] : [])),
  )
  const encoded = type.startsWith('multipart/') && Object.keys(encoding).length > 0
  return { [type]: { schema, ...(encoded ? { encoding } : {}) } }
}

/** A reference to a shared definition, or to a part of one: `#/$defs/User/properties/id`. */
const POINTER = /^#\/(?:\$defs|definitions)\/([^/]+)(.*)$/
const POINTERS = /"\$ref":"#\/(?:\$defs|definitions)\/([^"/]+)/g

class Builder {
  readonly schemas: Record<string, JsonSchema> = { Problem: PROBLEM, ValidationProblem: VALIDATION_PROBLEM }

  constructor(private readonly options: OpenApiOptions) {}

  /** JSON Schema (2020-12, which OpenAPI 3.1 uses) for a Standard Schema, or `{}` when it cannot be made. */
  convert(schema: StandardSchemaV1 | JsonSchema, direction: 'input' | 'output', where: string): JsonSchema {
    if (!('~standard' in schema)) return schema as JsonSchema
    const standard = schema as StandardSchemaV1
    const converter = (standard['~standard'] as { jsonSchema?: Record<string, (o: object) => JsonSchema> })
      .jsonSchema
    let json: JsonSchema | undefined
    let reason: string | undefined
    try {
      json = converter?.[direction]?.({ target: 'draft-2020-12' })
    } catch (error) {
      // Zod says here that a date or a transform has no JSON Schema: worth passing on.
      reason = error instanceof Error ? error.message : String(error)
    }
    json ??= this.options.toJsonSchema?.(standard, direction)
    if (!json) {
      this.options.onUnconverted?.(where, reason)
      return {}
    }
    const {
      $schema: _dialect,
      $defs,
      definitions,
      ...rest
    } = json as JsonSchema & {
      $defs?: Record<string, JsonSchema>
      definitions?: Record<string, JsonSchema>
    }
    // Shared definitions move to components.schemas, because `#/$defs/x` would point at the document root.
    const names = new Map<string, string>()
    const defs = { ...definitions, ...$defs }
    for (const name of Object.keys(defs)) names.set(name, this.#reserve(name, defs))
    const rewrite = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(rewrite)
      if (typeof value !== 'object' || value === null) return value
      const result: JsonSchema = {}
      for (const [key, item] of Object.entries(value)) {
        const ref = key === '$ref' && typeof item === 'string' ? POINTER.exec(item) : null
        result[key] = ref ? `#/components/schemas/${names.get(ref[1]!) ?? ref[1]}${ref[2]}` : rewrite(item)
      }
      return result
    }
    for (const [name, definition] of Object.entries(defs))
      this.schemas[names.get(name)!] = rewrite(definition) as JsonSchema
    return rewrite(rest) as JsonSchema
  }

  /** A free name in components.schemas: the same name with the same content is shared, otherwise numbered. */
  #reserve(name: string, defs: Record<string, JsonSchema>): string {
    // With all that it points at: the same text means another thing beside another `$defs`.
    let text = JSON.stringify(defs[name])
    const added = new Set([name])
    for (const found of text.matchAll(POINTERS)) added.add(found[1]!)
    for (const one of added) {
      if (one === name || !Object.hasOwn(defs, one)) continue
      const more = JSON.stringify(defs[one])
      text += `\n${one}:${more}`
      for (const found of more.matchAll(POINTERS)) added.add(found[1]!)
    }
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? name : `${name}${n}`
      const existing = this.#reserved.get(candidate)
      if (existing === undefined || existing === text) {
        this.#reserved.set(candidate, text)
        return candidate
      }
    }
  }

  readonly #reserved = new Map<string, string>([
    ['Problem', ''],
    ['ValidationProblem', ''],
  ])
}

function parameters(
  where: 'path' | 'query' | 'header' | 'cookie',
  json: JsonSchema | undefined,
  pathParams: string[],
) {
  const properties = (json?.properties ?? {}) as Record<string, JsonSchema>
  const required = (json?.required ?? []) as string[]
  const one = (name: string, schema: JsonSchema, isRequired: boolean) => {
    const { description, ...rest } = schema
    return { name, in: where, required: isRequired, ...(description ? { description } : {}), schema: rest }
  }
  if (where === 'path')
    return pathParams.map((name) => one(name, properties[name] ?? { type: 'string' }, true))
  if (json && !json.properties) {
    // Not an object with known keys (a union, a record): documented as one free-form parameter.
    return where === 'query'
      ? [{ name: 'query', in: 'query', style: 'form', explode: true, schema: json }]
      : []
  }
  return Object.entries(properties).map(([name, schema]) => one(name, schema, required.includes(name)))
}

const METHODS_OF_ALL = ['get', 'post', 'put', 'patch', 'delete']

/**
 * A path parameter is always required in OpenAPI, so a route with an optional one,
 * `/files/:id?`, is two paths: `/files` and `/files/:id`. As in Hono, the path ends in front of a
 * parameter that is left out, and only a path that ends with `?` has optional ones.
 */
function withoutOptional(route: RouteInfo): RouteInfo[] {
  if (!route.path.endsWith('?')) return [route]
  const paths = new Set<string>()
  let path = ''
  for (const segment of segmentsOf(route.path)) {
    const optional = segment.startsWith('/:') && segment.endsWith('?')
    if (optional) paths.add(path || '/')
    path += optional ? segment.slice(0, -1) : segment
    if (optional) paths.add(path)
  }
  return [...paths.add(path)].map((path) => ({ ...route, path }))
}

/** Whether a parameter has a pattern, so that the route leaves some requests to the one behind it. */
const isPartial = (path: string): boolean => path.replace(/\{\.[*+]\}/g, '').includes('{')

/**
 * Which route the document has where several meet at one path and method. The routes are asked in
 * the order in which they answer, also those that the document leaves out: they answer too.
 */
class Places {
  readonly #places = new Map<
    string,
    {
      /** The versions whose requests a route in front takes: all of them, and those of a `*` or `{.+}`. */
      whole: Set<string | undefined>
      wide: Set<string | undefined>
      written?: { version: string | undefined; partial: boolean }
    }
  >()

  constructor(private readonly oneVersion: boolean) {}

  /** Whether the route is written there, in the place of one that is there already. */
  take(key: string, route: RouteInfo, version: string | undefined, hidden: boolean): boolean {
    const place = this.#places.get(key) ?? { whole: new Set(), wide: new Set() }
    this.#places.set(key, place)
    const { written } = place
    // A `*` or `{.+}` also takes several segments, which a parameter in front of it leaves to it.
    const wide = /\*|\{\.[*+]\}/.test(route.path)
    const taken = wide ? place.wide : place.whole
    // It never answers: one in front takes all of its requests.
    if (taken.has(undefined) || taken.has(version)) return false
    if (version === undefined && this.oneVersion && taken.size > 0) return false
    const partial = isPartial(route.path)
    if (!partial) place.whole.add(version)
    if (!partial && wide) place.wide.add(version)
    if (hidden) return false
    // Both answer. Of two versions the last is kept, and else the one that takes more.
    const versions = version !== undefined && written?.version !== undefined && written.version !== version
    if (written && !versions && !(written.partial && !partial)) return false
    place.written = { version, partial }
    return true
  }
}

/** Builds an OpenAPI 3.1 document from the app's route table. */
export function createOpenApiDocument(
  source: App | readonly RouteInfo[],
  options: OpenApiOptions,
): OpenApiDocument {
  const versioning = 'routes' in source ? source.versioning : undefined
  const listed = 'routes' in source ? source.routes() : source
  // In the order in which the app has them.
  // A list of routes says nothing of the versioning, and with `path` the order makes no difference.
  const all = versioning?.type === 'path' ? listed : versionsFirst(listed)
  const routes =
    options.apiVersion === undefined
      ? all
      : all.filter((route) => route.version === undefined || route.version === options.apiVersion)
  const builder = new Builder(options)
  const paths: OpenApiDocument['paths'] = {}
  const tagNames = new Set<string>()
  const operationIds = new Set<string>()
  const places = new Places(options.apiVersion !== undefined)

  for (const route of routes.flatMap(withoutOptional)) {
    const controller = route.controller as Class
    // A page and a socket are not part of the API.
    const hidden =
      route.kind === 'view' ||
      route.kind === 'socket' ||
      Boolean(getClassMeta(controller, EXCLUDE) || getMemberMeta(controller, route.handlerName, EXCLUDE))
    const name = `${controller.name}.${String(route.handlerName)}`
    const { path, params } = toOpenApiPath(route.path)
    // A version in the path is a part of it, and nothing else tells the routes apart.
    const version = versioning?.type === 'path' ? undefined : route.version
    const methods = (route.method === 'ALL' ? METHODS_OF_ALL : [route.method.toLowerCase()]).filter(
      (method) => places.take(`${method} ${path}`, route, version, hidden),
    )
    if (methods.length === 0) continue
    const meta = getMemberMeta(controller, route.handlerName, OPERATION) ?? {}
    const tags = [
      ...(getClassMeta(controller, TAGS) ?? []),
      ...(getMemberMeta(controller, route.handlerName, TAGS) ?? []),
    ]
    if (tags.length === 0) tags.push(controller.name.replace(/Controller$/, '') || controller.name)
    for (const tag of tags) tagNames.add(tag)

    const { schemas } = route
    const input = (part: 'params' | 'query' | 'headers' | 'cookies' | 'body') =>
      schemas[part] ? builder.convert(schemas[part], 'input', `${name} ${part}`) : undefined
    const requestParameters: unknown[] = [
      ...parameters('path', input('params'), params),
      ...parameters('query', input('query'), params),
      ...parameters('header', input('headers'), params),
      ...parameters('cookie', input('cookies'), params),
    ]
    if (route.version !== undefined && versioning?.type === 'header') {
      requestParameters.push({
        name: versioning.header,
        in: 'header',
        required: true,
        description: 'The API version',
        schema: { type: 'string', enum: [route.version] },
      })
    }
    for (const [name, { description, required }] of Object.entries(
      (route as InnerRoute).requestHeaders ?? {},
    )) {
      const declared = (requestParameters as Array<{ name: string; in: string }>).some(
        (parameter) => parameter.in === 'header' && parameter.name.toLowerCase() === name.toLowerCase(),
      )
      // A route that has the header in its `headers` schema describes it itself.
      if (declared) continue
      requestParameters.push({ name, in: 'header', required, description, schema: { type: 'string' } })
    }
    const described = getMemberMeta(controller, route.handlerName, BODY)
    const body = described ? builder.convert(described.schema, 'input', `${name} @ApiBody`) : input('body')
    const guarded = route.guards.length > 0 && !route.public
    // Named by a decorator, it holds without a guard too: middleware may ask for the token.
    const named = getMemberMeta(controller, route.handlerName, SECURITY) ?? getClassMeta(controller, SECURITY)
    const security = route.public ? undefined : (named ?? (guarded ? options.security : undefined))

    const responses: Record<string, unknown> = {}
    if (route.redirect) {
      responses[route.redirect.status] = {
        description: 'Redirect',
        headers: { location: { schema: { type: 'string' } } },
      }
    } else if (route.kind === 'sse') {
      // OpenAPI 3.1 cannot describe the events of a stream, so their schema is an extension.
      responses[route.status] = {
        description: 'A stream of server-sent events. The data of each event is JSON.',
        content: {
          'text/event-stream': {
            schema: { type: 'string' },
            ...(schemas.response
              ? { 'x-event-schema': builder.convert(schemas.response, 'output', `${name} event`) }
              : {}),
          },
        },
      }
    } else if (schemas.responses) {
      for (const [status, schema] of Object.entries(schemas.responses)) {
        responses[status] = {
          description: Number(status) >= 400 ? 'Error' : 'Successful response',
          ...(schema
            ? {
                content: {
                  'application/json': {
                    schema: builder.convert(schema, 'output', `${name} response ${status}`),
                  },
                },
              }
            : {}),
        }
      }
    } else if (schemas.response) {
      responses[route.status] = {
        description: 'Successful response',
        content: {
          'application/json': { schema: builder.convert(schemas.response, 'output', `${name} response`) },
        },
      }
    }
    // `??=`: a status that the route declares itself, in `responses`, keeps its own schema.
    if (schemas.params || schemas.query || schemas.headers || schemas.cookies || schemas.body) {
      responses[400] ??= problem('The request did not pass validation', 'ValidationProblem')
    }
    if (route.bodyLimit !== undefined) responses[413] ??= problem('The request body is too large')
    if (schemas.body) responses[415] ??= problem('The body is neither JSON nor a form')
    if (guarded) {
      if (security?.length) responses[401] ??= problem('Not authenticated')
      responses[403] ??= problem('Not allowed')
    }
    for (const [status, description] of Object.entries(route.problems ?? {})) {
      responses[status] ??= problem(description)
    }
    const declared = [
      ...(getClassMeta(controller, RESPONSES) ?? []),
      ...(getMemberMeta(controller, route.handlerName, RESPONSES) ?? []),
    ]
    for (const response of declared) {
      const errorStatus = typeof response.status === 'number' && response.status >= 400
      responses[response.status] = {
        description: response.description ?? (errorStatus ? 'Error' : 'Successful response'),
        ...(response.schema
          ? {
              content: {
                [response.contentType ?? 'application/json']: {
                  schema: builder.convert(response.schema, 'output', `${name} response ${response.status}`),
                },
              },
            }
          : {}),
      }
    }
    // Without a response schema or a declared success, the status is the route's default.
    if (!Object.keys(responses).some((status) => /^[23]/.test(status))) {
      responses[route.status] = { description: 'Successful response' }
    }

    for (const method of methods) {
      const base = meta.operationId ?? `${controller.name}_${String(route.handlerName)}`
      let operationId = route.method === 'ALL' ? `${base}_${method}` : base
      for (let n = 2; operationIds.has(operationId); n++) operationId = `${base}_${n}`
      operationIds.add(operationId)
      const item = paths[path] ?? {}
      paths[path] = item
      item[method] = {
        operationId,
        tags,
        ...(meta.summary ? { summary: meta.summary } : {}),
        ...(meta.description ? { description: meta.description } : {}),
        ...(meta.deprecated ? { deprecated: true } : {}),
        ...(route.version === undefined ? {} : { 'x-api-version': route.version }),
        ...(requestParameters.length ? { parameters: requestParameters } : {}),
        ...(body
          ? {
              requestBody: {
                ...(described?.description ? { description: described.description } : {}),
                required: described?.required ?? (schemas.body ? !acceptsNothing(schemas.body) : true),
                content: contentOf(body, builder.schemas, described?.contentType),
              },
            }
          : {}),
        responses,
        ...(security?.length ? { security } : {}),
      }
    }
  }

  const described = new Map((options.tags ?? []).map((tag) => [tag.name, tag]))
  const tags = [...new Set([...described.keys(), ...tagNames])].map((name) => described.get(name) ?? { name })
  return {
    openapi: '3.1.0',
    info: options.info,
    ...(options.servers ? { servers: options.servers } : {}),
    ...(tags.length ? { tags } : {}),
    paths,
    components: {
      schemas: builder.schemas,
      ...(options.securitySchemes ? { securitySchemes: options.securitySchemes } : {}),
    },
  }
}

export interface OpenApiPluginOptions extends OpenApiOptions {
  /** Path of the JSON document, outside the app's prefix. Default `openapi.json`. */
  path?: string
  /**
   * Guards in front of the document and the page, after the app's `guards`. As `guards` of a mounted
   * router, but for these paths alone and nothing below them.
   */
  guards?: GuardLike[]
  /**
   * No guard runs in front of the document and the page, the app's included. As `public` of a mounted
   * router. A browser that opens the page sends no token, so an app whose guard reads one needs this.
   */
  public?: boolean
  /**
   * Path of a Swagger UI page, for example `docs`, outside the app's prefix. Needs `@hono/swagger-ui`.
   * Default: no page.
   */
  ui?: string | false
  /**
   * Where the page gets `swagger-ui.css` and `swagger-ui-bundle.js` from: a path or URL without
   * the names, for example `/swagger`, where the app serves those of the package `swagger-ui-dist`.
   * Default: one fixed version from jsDelivr, which the browser runs only when it is unchanged.
   */
  uiAssets?: string
  /** Hono middleware in front of the document and the page, behind the guards. For example basic auth. */
  middleware?: MiddlewareHandler[]
}

/** What the page loads when the app does not serve it: the version, and what its files must be. */
const SWAGGER = {
  base: 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.36.0',
  css: 'sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc',
  js: 'sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+',
}

/** The body of the page. `@hono/swagger-ui` puts no `integrity` on what it loads. */
function swaggerPage(document: string, assets: string | undefined): string {
  const quoted = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  const base = quoted((assets ?? SWAGGER.base).replace(/\/+$/, ''))
  const checked = (hash: string) =>
    assets === undefined ? ` integrity="${hash}" crossorigin="anonymous"` : ''
  return `<div id="swagger-ui"></div>
<link rel="stylesheet" href="${base}/swagger-ui.css"${checked(SWAGGER.css)} />
<script src="${base}/swagger-ui-bundle.js"${checked(SWAGGER.js)}></script>
<script>
  window.onload = () => {
    window.ui = SwaggerUIBundle({ dom_id: '#swagger-ui', url: ${JSON.stringify(document).replace(/</g, '\\u003c')} })
  }
</script>`
}

/** The files of Swagger UI that the app itself serves for the page at `page`, so that its guards cover them. */
function ownFiles(assets: string | undefined, page: string): string[] {
  if (assets === undefined) return []
  const app = 'http://app.invalid'
  return ['swagger-ui.css', 'swagger-ui-bundle.js'].flatMap((name) => {
    const url = new URL(`${assets.replace(/\/+$/, '')}/${name}`, `${app}${page}`)
    return url.origin === app ? [decodeURI(url.pathname)] : []
  })
}

/** For the page and a preflight of it alone: a controller may have another method at the same path. */
function inFront(router: Hono, middleware: readonly MiddlewareHandler[] = []): void {
  for (const handler of middleware) router.on(['GET', 'OPTIONS'], '/', handler)
}

/** The router of the document. It is built on the first request, of the routes that the app has then. */
function documentRouter(options: OpenApiPluginOptions): Hono {
  const app = inject(App)
  // One document for each API version that is asked for, and one for no version.
  const documents = new Map<string | undefined, OpenApiDocument>()
  const versions = new Set(app.routes().map((route) => route.version))
  const build = (apiVersion: string | undefined) => {
    const unconverted: string[] = []
    const document = createOpenApiDocument(app, {
      ...options,
      apiVersion: apiVersion ?? options.apiVersion,
      onUnconverted: (where, reason) => {
        unconverted.push(reason ? `${where}: ${reason}` : where)
        options.onUnconverted?.(where, reason)
      },
    })
    if (unconverted.length) {
      app.logger.warn('OpenAPI: some schemas have no JSON Schema and are documented as any value', {
        schemas: unconverted,
      })
    }
    documents.set(apiVersion, document)
    return document
  }
  const router = new Hono()
  inFront(router, options.middleware)
  return router.get('/', (c) => {
    // `?version=2`: the document of one API version. An unknown version gets the whole one, and
    // with `apiVersion` there is only that one: nobody is told of the others.
    const asked = options.apiVersion === undefined ? c.req.query('version') : undefined
    const apiVersion = asked !== undefined && versions.has(asked) ? asked : undefined
    return c.json(documents.get(apiVersion) ?? build(apiVersion))
  })
}

/** The router of the Swagger UI page. */
async function pageRouter(documentPath: string, options: OpenApiPluginOptions): Promise<Hono> {
  let swaggerUI: typeof import('@hono/swagger-ui').swaggerUI
  try {
    ;({ swaggerUI } = await import('@hono/swagger-ui'))
  } catch (cause) {
    throw new Error('hino: openapi({ ui }) needs the package @hono/swagger-ui. Install it, or remove `ui`.', {
      cause,
    })
  }
  const router = new Hono()
  inFront(router, options.middleware)
  const page = swaggerUI({
    url: documentPath,
    manuallySwaggerUIHtml: () => swaggerPage(documentPath, options.uiAssets),
  })
  return router.get('/', (c, next) => {
    // The page sends requests with what the user has, so no other site may show it in a frame.
    c.header('x-frame-options', 'DENY')
    // Beside a policy that the app has set already: a browser keeps to both.
    c.header('content-security-policy', "frame-ancestors 'none'", { append: true })
    return page(c, next)
  })
}

/**
 * Serves the OpenAPI document, and optionally a Swagger UI page:
 * `createApp({ plugins: [openapi({ info: { title: 'Shop', version: '1.0.0' }, ui: 'docs' })] })`.
 * The document is built on the first request and kept. Both are behind the app's `guards`, unless
 * `public: true` says otherwise.
 */
export function openapi(options: OpenApiPluginOptions): Plugin {
  const pathOf = (path: string) => `/${path.replace(/^\/+/, '')}`
  const documentPath = pathOf(options.path ?? 'openapi.json')
  const access = { guards: options.guards, public: options.public }
  const mount: InnerMount[] = [
    { ...access, path: documentPath, router: () => documentRouter(options), exact: { files: [] } },
  ]
  if (options.ui) {
    const path = pathOf(options.ui)
    mount.push({
      ...access,
      path,
      router: () => pageRouter(documentPath, options),
      exact: { files: ownFiles(options.uiAssets, path) },
    })
  }
  return { name: 'openapi', mount }
}

// What `@Tool()`, `@Resource()` and `@Prompt()` share: a marked route, the JSON Schema of its
// input as one object, and a call of it with that object, as a request through the app.
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { App } from '../app.js'
import { madeFor } from '../http/client-address.js'
import { obstacle, type Pin, segmentsOf } from '../http/pinned.js'
import type { RouteInfo } from '../http/router.js'
import { getMemberMeta, type MetaKey } from '../metadata.js'
import type { ToolCallOptions, ToolResult } from './index.js'
import { sendPinned } from './pins.js'

export type JsonSchema = Record<string, unknown>

export interface ToolsOptions {
  /**
   * JSON Schema for a schema whose library does not make it itself. Zod 4, Valibot and
   * ArkType do. Called with the schema and `'input'` or `'output'`.
   */
  toJsonSchema?: (schema: StandardSchemaV1, direction: 'input' | 'output') => JsonSchema | undefined
  /**
   * The version that a tool of a handler with several versions calls: its route of this
   * version. Routes without a version are tools either way. Without it, the first version
   * listed. As `apiVersion` of `createOpenApiDocument()`.
   */
  apiVersion?: string
}

export const describe = (route: RouteInfo) => `${route.controller.name}.${String(route.handlerName)}`

function jsonSchemaOf(
  schema: StandardSchemaV1,
  direction: 'input' | 'output',
  options: ToolsOptions,
  where: string,
): JsonSchema {
  const converter = (schema['~standard'] as { jsonSchema?: Record<string, (o: object) => JsonSchema> })
    .jsonSchema
  let json: JsonSchema | undefined
  let cause: unknown
  try {
    json = converter?.[direction]?.({ target: 'draft-2020-12' })
  } catch (error) {
    cause = error
  }
  json ??= options.toJsonSchema?.(schema, direction)
  if (!json) {
    // With a reason, the library can make JSON Schema and this schema is what it cannot do.
    throw new Error(
      `hino: ${where} cannot be turned into JSON Schema` +
        (cause instanceof Error
          ? `: ${cause.message}. Change that part of the schema, or pass \`toJsonSchema\`.`
          : '. Use a schema library that makes JSON Schema, as Zod 4 does, or pass `toJsonSchema`.'),
      { cause },
    )
  }
  const { $schema: _dialect, ...rest } = json
  return rest
}

/** A parameter as one segment of a path, with its pattern and its `?`. */
const PARAMETER = /^\/:([\w-]+)(?:\{.*\})?(\?)?/

/** The names of the parameters in a Hono path: `/users/:id/files/:name?`. */
function pathParameters(path: string): Array<{ name: string; optional: boolean }> {
  // Hono reads a `?` only when the path ends with one.
  const some = path.endsWith('?')
  return segmentsOf(path).flatMap((segment) => {
    const match = PARAMETER.exec(segment)
    return match ? [{ name: match[1]!, optional: some && match[2] === '?' }] : []
  })
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a request to the route came to, with the type of what it sent. */
export interface Sent extends ToolResult {
  contentType: string
  /** The body as the route wrote it. */
  text: string
}

export interface Operation {
  inputSchema: JsonSchema
  outputSchema: JsonSchema | undefined
  /** The route's path parameters. */
  inPath: ReturnType<typeof pathParameters>
  send(input?: Record<string, unknown>, call?: ToolCallOptions): Promise<Sent>
}

/**
 * The routes that carry the decorator of `key`, one for each handler, in the version that
 * `apiVersion` asks for. `where` names the decorator and the handler in a boot error.
 */
export function marked<T>(app: App, key: MetaKey<T>, decorator: string, options: ToolsOptions) {
  const list: Array<{ route: RouteInfo; marker: T; where: string }> = []
  // By the class itself: two controllers may have the same name.
  const seen = new Map<unknown, Set<string | symbol>>()
  const noun = decorator.slice(1, -2).toLowerCase()
  for (const route of app.routes()) {
    const marker = getMemberMeta(route.controller, route.handlerName, key) as T | undefined
    // A handler with several versions, or several paths, has several rows. The first one is taken.
    const handlers = seen.get(route.controller) ?? new Set()
    if (!marker || handlers.has(route.handlerName)) continue
    const { apiVersion } = options
    if (apiVersion !== undefined && route.version !== undefined && route.version !== apiVersion) continue
    seen.set(route.controller, handlers.add(route.handlerName))
    const where = `${decorator} on ${describe(route)}`

    if (route.kind !== 'json') {
      const kinds = {
        sse: 'a stream (@Sse())',
        view: 'a page (@Render())',
        socket: 'a WebSocket (@Socket())',
      }
      throw new Error(`hino: ${where}: a ${noun} answers with JSON, and this route is ${kinds[route.kind]}.`)
    }
    if (route.method === 'ALL' || route.path.includes('*')) {
      throw new Error(`hino: ${where}: a ${noun} needs one method and a path without \`*\`.`)
    }
    list.push({ route, marker, where })
  }
  return list
}

/** The name of a tool or a prompt: the one given, or the controller's and the method's. */
export function nameOf(route: RouteInfo, given: string | undefined, where: string): string {
  const name =
    given ??
    `${route.controller.name.replace(/Controller$/, '').replace(/^./, (c) => c.toLowerCase())}_${String(route.handlerName)}`
  if (!/^[\w.-]{1,128}$/.test(name)) {
    throw new Error(`hino: ${where}: the name "${name}" may have letters, digits, "_", "-" and "." only.`)
  }
  return name
}

const SAID = new WeakMap<App, Set<string>>()

export function operationOf(app: App, route: RouteInfo, where: string, options: ToolsOptions): Operation {
  const noun = where.slice(1, where.indexOf('(')).toLowerCase()
  // The input: path parameters, query and body as one object. Each name belongs to one of them.
  const properties: Record<string, JsonSchema> = {}
  const required = new Set<string>()
  // What a `$ref` names, under the two names that converters have for it.
  const defs = { $defs: Object.create(null), definitions: Object.create(null) } as Record<
    '$defs' | 'definitions',
    Record<string, JsonSchema>
  >
  // Two that differ under `definitions` stop no boot: the tool is without that word then.
  let isSplit = false
  const source = new Map<string, 'params' | 'query' | 'body'>()
  const add = (part: 'params' | 'query' | 'body', json: JsonSchema) => {
    if (json.type !== 'object' && !json.properties) {
      throw new Error(
        `hino: ${where}: the \`${part}\` schema must be an object with named fields, ` +
          'so that each field can be an argument of the tool.',
      )
    }
    for (const word of ['$defs', 'definitions'] as const) {
      for (const [key, value] of Object.entries((json[word] ?? {}) as Record<string, JsonSchema>)) {
        if (defs[word][key] && JSON.stringify(defs[word][key]) !== JSON.stringify(value)) {
          if (word === '$defs') throw new Error(`hino: ${where}: two schemas define "${key}" differently.`)
          isSplit = true
        }
        defs[word][key] = value
      }
    }
    for (const [key, value] of Object.entries((json.properties ?? {}) as Record<string, JsonSchema>)) {
      const other = source.get(key)
      if (other && other !== part) {
        throw new Error(
          `hino: ${where}: "${key}" is in both \`${other}\` and \`${part}\`. ` +
            `A ${noun} has one object of arguments, so each name can be used once. Rename one.`,
        )
      }
      source.set(key, part)
      properties[key] = value
    }
    for (const key of (json.required ?? []) as string[]) required.add(key)
  }

  const { params, query, body, response } = route.schemas
  if (body && route.method === 'GET') {
    throw new Error(
      `hino: ${where}: the route has a \`body\` schema, and a GET request has no body. Use \`query\`, or @Post().`,
    )
  }
  const inPath = pathParameters(route.path)
  if (params) add('params', jsonSchemaOf(params, 'input', options, `${where} (params)`))
  for (const parameter of inPath) {
    // Only `params` has been added by now. `query` and `body` are refused below for a name it has.
    if (!source.has(parameter.name)) {
      source.set(parameter.name, 'params')
      properties[parameter.name] = { type: 'string' }
    }
    if (!parameter.optional) required.add(parameter.name)
  }
  if (query) add('query', jsonSchemaOf(query, 'input', options, `${where} (query)`))
  if (body) add('body', jsonSchemaOf(body, 'input', options, `${where} (body)`))

  const inputSchema: JsonSchema = {
    type: 'object',
    properties,
    ...(required.size > 0 ? { required: [...required] } : {}),
    ...Object.fromEntries(
      Object.entries(defs).filter(
        ([word, named]) => !(isSplit && word === 'definitions') && Object.keys(named).length > 0,
      ),
    ),
  }
  const output = response ? jsonSchemaOf(response, 'output', options, `${where} (response)`) : undefined
  const hasBody = body !== undefined
  const versioning = app.versioning
  const versionHeaders: Record<string, string> =
    route.version === undefined || !versioning
      ? {}
      : versioning.type === 'header'
        ? { [versioning.header.toLowerCase()]: route.version }
        : versioning.type === 'media-type'
          ? { accept: `application/json;${versioning.key ?? 'v='}${route.version}` }
          : {}

  /** Says it once: an agent may try again and again, and `tools(app)` may be called for each. */
  const warnOnce = (about: string, message: string) => {
    const said = SAID.get(app) ?? new Set()
    SAID.set(app, said)
    if (said.has(`${where} ${about}`)) return
    said.add(`${where} ${about}`)
    app.logger.warn(`hino: ${where}: ${message}`)
  }
  return {
    inputSchema,
    outputSchema: output,
    inPath,
    async send(input = {}, call = {}) {
      const search = new URLSearchParams()
      // Without a prototype: a parameter named `constructor` that is not given is not there, and an
      // argument named `__proto__` is one like any other.
      const payload: Record<string, unknown> = Object.create(null)
      const inParams: Record<string, unknown> = Object.create(null)
      for (const [key, value] of Object.entries(input)) {
        // A name the schemas do not know goes where a strict schema would refuse it.
        const part = source.get(key) ?? (hasBody ? 'body' : 'query')
        if (part === 'params') inParams[key] = value
        else if (part === 'body') payload[key] = value
        else if (value !== undefined && value !== null) {
          for (const item of Array.isArray(value) ? value : [value]) {
            search.append(
              key,
              typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item),
            )
          }
        }
      }
      // A URL drops "." and takes ".." as "one segment up", so such an argument would send
      // the request to another route: one that may not be a tool at all.
      const refused = (detail: string, status = 400): Sent => ({
        status,
        isError: true,
        contentType: 'application/problem+json',
        text: '',
        data: { type: 'about:blank', title: status === 404 ? 'Not Found' : 'Bad Request', status, detail },
      })
      const absent = (value: unknown) => value === undefined || value === null || String(value) === ''
      const dots = Object.entries(inParams).find(([, value]) => ['.', '..'].includes(String(value)))
      if (dots) return refused(`The argument "${dots[0]}" cannot be "." or "..": it is a part of the path`)
      const broken = Object.entries(inParams).find(([, value]) => /\p{Surrogate}/u.test(String(value)))
      if (broken)
        return refused(`The argument "${broken[0]}" has half of a surrogate pair, which no URL can hold`)
      // Without its segment the path is the path of another route, and so is a path with an
      // empty one. Only a parameter that the route marks with `?` may be left out.
      const missing = inPath.find((parameter) => !parameter.optional && absent(inParams[parameter.name]))
      if (missing) return refused(`The argument "${missing.name}" is required: it is a part of the path`)
      // The path ends in front of the first one that is left out, as it does in Hono: what comes
      // behind it would be taken for its value.
      const left = inPath.findIndex((parameter) => absent(inParams[parameter.name]))
      const behind = left < 0 ? undefined : inPath.slice(left).find(({ name }) => !absent(inParams[name]))
      if (behind) {
        return refused(
          `The argument "${behind.name}" needs "${inPath[left]!.name}", which is in front of it in the path`,
        )
      }
      const segments = segmentsOf(route.path)
      const end = segments.findIndex((segment) => {
        const name = PARAMETER.exec(segment)?.[1]
        return name !== undefined && absent(inParams[name])
      })
      const declared = end < 0 ? segments : segments.slice(0, end)
      const path = declared
        .map((segment) =>
          segment.replace(
            PARAMETER,
            (_match, key: string) => `/${encodeURIComponent(String(inParams[key]))}`,
          ),
        )
        .join('')
      const queryString = search.toString()
      const sent = hasBody ? JSON.stringify(payload) : undefined
      const request = new Request(`http://localhost${path || '/'}${queryString ? `?${queryString}` : ''}`, {
        method: route.method,
        headers: {
          ...Object.fromEntries(
            Object.entries(call.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]),
          ),
          // Last: the caller's `accept` must not ask for another version of the route.
          ...versionHeaders,
          // A browser's form can be a POST without a content type, so `csrf()` refuses one that has
          // none. No form can say JSON, and nothing reads the type where there is no body.
          ...(sent === undefined
            ? route.method === 'GET'
              ? {}
              : { 'content-type': 'application/json' }
            : {
                'content-type': 'application/json',
                // With its length known, a body limit reads the header and not the body, which
                // would put another request in the place of this one.
                'content-length': String(new TextEncoder().encode(sent).length),
              }),
        },
        ...(sent === undefined ? {} : { body: sent }),
        ...(call.signal ? { signal: call.signal } : {}),
      })
      const none = () =>
        refused(`There is nothing for these arguments: their path is not one of this ${noun}`, 404)
      const warnOf = (other: string) =>
        warnOnce(
          other,
          `a call was sent to "${other}", by its arguments or by middleware, and not to ${route.method} ` +
            `${route.path}. That was refused. See "The call reaches that route or none" in the guide of hinojs/mcp.`,
        )
      // The arguments are a part of the path, which may be that of another route.
      const inTheWay = obstacle(app, route, request, declared, call.env)
      if (inTheWay) warnOf(inTheWay)
      if (inTheWay !== undefined) return none()
      if (call.from) madeFor(request, call.from)
      const at = app.hono.getPath(request, { env: call.env as object })
      const pin: Pin = { app, route, request, path: at, declared, state: 'on its way' }
      let response: Response
      try {
        response = await sendPinned(pin, call.env)
      } finally {
        if (pin.state !== 'entered') pin.state = 'over'
      }
      if (pin.refused !== undefined) warnOf(pin.refused)
      // What middleware refuses is the result, also after it was refused something itself.
      const { status } = response
      if (pin.state === 'over' && (status < 400 || (status === 404 && pin.refused !== undefined))) {
        await response.body?.cancel()
        if (pin.refused === undefined) {
          warnOnce(
            '',
            `something in front of ${route.path} answered a call with ${status} and the route did not run, ` +
              'so the answer was not given to the caller. A cache belongs on the route itself, with @Use().',
          )
        }
        return none()
      }
      const text = await response.text()
      let data: unknown
      if (text !== '') {
        try {
          data = /json/i.test(response.headers.get('content-type') ?? '') ? JSON.parse(text) : text
        } catch {
          data = text
        }
      }
      const contentType = response.headers.get('content-type') ?? ''
      return { status: response.status, isError: response.status >= 400, data, contentType, text }
    },
  }
}

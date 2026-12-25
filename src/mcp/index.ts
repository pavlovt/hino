// MCP (Model Context Protocol): the routes marked with `@Tool()` as tools, for an agent that
// connects to the app over HTTP (`mcp()`), or for an LLM SDK in the same process (`tools()`).
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { App, Plugin } from '../app.js'
import { madeFor } from '../http/client-address.js'
import type { MethodDecorator } from '../http/decorators.js'
import type { RouteInfo } from '../http/router.js'
import { createMetaKey, getMemberMeta, type MemberContext, setMemberMeta } from '../metadata.js'

type JsonSchema = Record<string, unknown>

/** What a client may assume about a tool. Hints, not promises. */
export interface ToolAnnotations {
  /** The tool changes nothing. */
  readOnlyHint?: boolean
  /** The tool may delete or overwrite. */
  destructiveHint?: boolean
  /** Calling it again with the same input changes nothing more. */
  idempotentHint?: boolean
  /** The tool reaches things outside the app, such as the web. */
  openWorldHint?: boolean
}

export interface ToolOptions {
  /**
   * The tool's name: letters, digits, `_`, `-` and `.`. Default: the controller's name
   * without `Controller`, and the method: `UserController.create` is `user_create`.
   */
  name?: string
  /** What the tool does and when to use it. The model reads this to choose a tool. */
  description: string
  /** A name for people, shown by clients that list tools. */
  title?: string
  /** Default: from the HTTP method. `GET` is read-only, `DELETE` is destructive, `PUT` and `DELETE` are idempotent. */
  annotations?: ToolAnnotations
}

const TOOL = createMetaKey<ToolOptions>('mcp.tool')

/**
 * Makes a route a tool. Nothing is a tool without it. A tool call is a request to the route,
 * so its middleware, guards and schemas apply as over HTTP.
 */
export function Tool(options: ToolOptions): MethodDecorator {
  return (_value, context) => setMemberMeta(context as MemberContext, TOOL, options)
}

/** What a tool call came to. */
export interface ToolResult {
  /** The status of the route's response. */
  status: number
  /** `true` for a status of 400 and above. `data` is then the problem document. */
  isError: boolean
  /** The response body: JSON as a value, other text as a string, `undefined` for none. */
  data: unknown
}

export interface ToolCallOptions {
  /** Headers for the request to the route, such as `authorization`. */
  headers?: Record<string, string>
  signal?: AbortSignal
  /** The runtime's bindings for the request (`c.env`), for a route that reads them. */
  env?: unknown
  /**
   * The request that the call is made for, when there is one: `clientAddress()` in the route is
   * then that request's, and a rate limit counts the call for the same client.
   */
  from?: Context
}

/** A route as a tool: what `tools(app)` returns, and what `mcp()` serves. */
export interface ToolInfo {
  name: string
  title?: string
  description: string
  /** JSON Schema of the input: the route's `params`, `query` and `body` as one object. */
  inputSchema: JsonSchema
  /** JSON Schema of the result, when the route's `response` schema is an object. */
  outputSchema?: JsonSchema
  annotations: ToolAnnotations
  route: RouteInfo
  /** Calls the route through the app, as a request, and returns what it answered. */
  execute(input?: Record<string, unknown>, options?: ToolCallOptions): Promise<ToolResult>
}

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

const describe = (route: RouteInfo) => `${route.controller.name}.${String(route.handlerName)}`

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
      `hino: @Tool() on ${where} cannot be turned into JSON Schema` +
        (cause instanceof Error
          ? `: ${cause.message}. Change that part of the schema, or pass \`toJsonSchema\`.`
          : '. Use a schema library that makes JSON Schema, as Zod 4 does, or pass `toJsonSchema`.'),
      { cause },
    )
  }
  const { $schema: _dialect, ...rest } = json
  return rest
}

/** The names of the parameters in a Hono path: `/users/:id/files/:name?`. */
function pathParameters(path: string): Array<{ name: string; optional: boolean }> {
  return [...path.matchAll(/:([\w-]+)(?:\{[^/]*\})?(\?)?/g)].map((match) => ({
    name: match[1]!,
    optional: match[2] === '?',
  }))
}

const DEFAULT_ANNOTATIONS: Record<string, ToolAnnotations> = {
  GET: { readOnlyHint: true },
  HEAD: { readOnlyHint: true },
  PUT: { readOnlyHint: false, idempotentHint: true },
  DELETE: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The app's tools: every route with `@Tool()`, with its JSON Schema and an `execute` that
 * calls the route. For an LLM SDK's tool runner in the same process; `mcp()` serves the
 * same list to agents elsewhere.
 */
export function tools(app: App, options: ToolsOptions = {}): ToolInfo[] {
  const list: ToolInfo[] = []
  const taken = new Map<string, RouteInfo>()
  // By the class itself: two controllers may have the same name.
  const seen = new Map<unknown, Set<string | symbol>>()

  for (const route of app.routes()) {
    const tool = getMemberMeta(route.controller, route.handlerName, TOOL)
    // A handler with several versions, or several paths, has several rows. The first one is the tool.
    const handlers = seen.get(route.controller) ?? new Set()
    if (!tool || handlers.has(route.handlerName)) continue
    const { apiVersion } = options
    if (apiVersion !== undefined && route.version !== undefined && route.version !== apiVersion) continue
    seen.set(route.controller, handlers.add(route.handlerName))
    const where = describe(route)

    if (route.kind !== 'json') {
      const kinds = {
        sse: 'a stream (@Sse())',
        view: 'a page (@Render())',
        socket: 'a WebSocket (@Socket())',
      }
      throw new Error(
        `hino: @Tool() on ${where}: a tool answers with JSON, and this route is ${kinds[route.kind]}.`,
      )
    }
    if (route.method === 'ALL' || route.path.includes('*')) {
      throw new Error(`hino: @Tool() on ${where}: a tool needs one method and a path without \`*\`.`)
    }
    const name =
      tool.name ??
      `${route.controller.name.replace(/Controller$/, '').replace(/^./, (c) => c.toLowerCase())}_${String(route.handlerName)}`
    if (!/^[\w.-]{1,128}$/.test(name)) {
      throw new Error(
        `hino: @Tool() on ${where}: the name "${name}" may have letters, digits, "_", "-" and "." only.`,
      )
    }
    const first = taken.get(name)
    if (first) {
      throw new Error(
        `hino: two tools are named "${name}": ${describe(first)} and ${where}. Give one a \`name\`.`,
      )
    }
    taken.set(name, route)

    // The input: path parameters, query and body as one object. Each name belongs to one of them.
    const properties: Record<string, JsonSchema> = {}
    const required = new Set<string>()
    const defs: Record<string, JsonSchema> = {}
    const source = new Map<string, 'params' | 'query' | 'body'>()
    const add = (part: 'params' | 'query' | 'body', json: JsonSchema) => {
      if (json.type !== 'object' && !json.properties) {
        throw new Error(
          `hino: @Tool() on ${where}: the \`${part}\` schema must be an object with named fields, ` +
            'so that each field can be an argument of the tool.',
        )
      }
      for (const [key, value] of Object.entries((json.$defs ?? {}) as Record<string, JsonSchema>)) {
        if (defs[key] && JSON.stringify(defs[key]) !== JSON.stringify(value)) {
          throw new Error(`hino: @Tool() on ${where}: two schemas define "${key}" differently.`)
        }
        defs[key] = value
      }
      for (const [key, value] of Object.entries((json.properties ?? {}) as Record<string, JsonSchema>)) {
        const other = source.get(key)
        if (other && other !== part) {
          throw new Error(
            `hino: @Tool() on ${where}: "${key}" is in both \`${other}\` and \`${part}\`. ` +
              'A tool has one object of arguments, so each name can be used once. Rename one.',
          )
        }
        source.set(key, part)
        properties[key] = value
      }
      for (const key of (json.required ?? []) as string[]) required.add(key)
    }

    const { params, query, body, response } = route.schemas
    const inPath = pathParameters(route.path)
    if (params) add('params', jsonSchemaOf(params, 'input', options, `${where} (params)`))
    for (const parameter of inPath) {
      if (!source.has(parameter.name)) {
        source.set(parameter.name, 'params')
        properties[parameter.name] = { type: 'string' }
      } else if (source.get(parameter.name) !== 'params') {
        throw new Error(
          `hino: @Tool() on ${where}: "${parameter.name}" is a path parameter and a field of another schema.`,
        )
      }
      if (!parameter.optional) required.add(parameter.name)
    }
    if (query) add('query', jsonSchemaOf(query, 'input', options, `${where} (query)`))
    if (body) add('body', jsonSchemaOf(body, 'input', options, `${where} (body)`))

    const inputSchema: JsonSchema = {
      type: 'object',
      properties,
      ...(required.size > 0 ? { required: [...required] } : {}),
      ...(Object.keys(defs).length > 0 ? { $defs: defs } : {}),
    }
    const output = response ? jsonSchemaOf(response, 'output', options, `${where} (response)`) : undefined
    const hasBody = body !== undefined
    const versioning = app.versioning
    const versionHeaders: Record<string, string> =
      route.version === undefined || !versioning
        ? {}
        : versioning.type === 'header'
          ? { [versioning.header]: route.version }
          : versioning.type === 'media-type'
            ? { accept: `application/json;${versioning.key ?? 'v='}${route.version}` }
            : {}

    list.push({
      name,
      ...(tool.title ? { title: tool.title } : {}),
      description: tool.description,
      inputSchema,
      // A result that is not an object, a list for example, is sent as text only.
      ...(output && output.type === 'object' ? { outputSchema: output } : {}),
      annotations: tool.annotations ?? DEFAULT_ANNOTATIONS[route.method] ?? { readOnlyHint: false },
      route,
      async execute(input = {}, call = {}) {
        const search = new URLSearchParams()
        const payload: Record<string, unknown> = {}
        const inParams: Record<string, unknown> = {}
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
        const refused = (detail: string): ToolResult => ({
          status: 400,
          isError: true,
          data: { type: 'about:blank', title: 'Bad Request', status: 400, detail },
        })
        const absent = (value: unknown) => value === undefined || value === null || String(value) === ''
        const dots = Object.entries(inParams).find(([, value]) => ['.', '..'].includes(String(value)))
        if (dots) return refused(`The argument "${dots[0]}" cannot be "." or "..": it is a part of the path`)
        // Without its segment the path is the path of another route, and so is a path with an
        // empty one. Only a parameter that the route marks with `?` may be left out.
        const missing = inPath.find((parameter) => !parameter.optional && absent(inParams[parameter.name]))
        if (missing) return refused(`The argument "${missing.name}" is required: it is a part of the path`)
        const path = route.path.replace(/\/:([\w-]+)(?:\{[^/]*\})?(\?)?/g, (_match, key: string) => {
          const value = inParams[key]
          return absent(value) ? '' : `/${encodeURIComponent(String(value))}`
        })
        const queryString = search.toString()
        const sent = hasBody ? JSON.stringify(payload) : undefined
        const request = new Request(`http://localhost${path || '/'}${queryString ? `?${queryString}` : ''}`, {
          method: route.method,
          headers: {
            ...versionHeaders,
            ...call.headers,
            ...(sent === undefined
              ? {}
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
        if (call.from) madeFor(request, call.from)
        const response = await app.fetch(request, call.env)
        const text = await response.text()
        let data: unknown
        if (text !== '') {
          try {
            data = /json/i.test(response.headers.get('content-type') ?? '') ? JSON.parse(text) : text
          } catch {
            data = text
          }
        }
        return { status: response.status, isError: response.status >= 400, data }
      },
    })
  }
  return list
}

export interface McpOptions extends ToolsOptions {
  /** Where the endpoint is. Default `/mcp`. */
  path?: string
  /** The server's name and version, as a client shows them. */
  name: string
  version: string
  /** Told to the model once, when a client connects: what the tools are for. */
  instructions?: string
  /**
   * The headers of a client's request that go with each tool call to the route. Default
   * `['authorization']`, so that the route's guards see the caller.
   */
  forward?: string[]
  /**
   * The `Origin` values a browser may call the endpoint from. Give it for an endpoint that
   * browsers can reach, on localhost too: it stops another site's page from calling it.
   */
  allowedOrigins?: string[]
  /** The `Host` values the endpoint answers to. With `allowedOrigins`, for the same protection. */
  allowedHosts?: string[]
  /** Hono middleware in front of the endpoint, for example `bearerAuth()`. The tools' own guards run either way. */
  middleware?: MiddlewareHandler[]
  /**
   * The largest request body, in bytes, that the endpoint reads. The endpoint is not a route
   * of the application, so `createApp({ bodyLimit })` does not cover it. Default 1 MB;
   * `false` for none.
   */
  bodyLimit?: number | false
}

/**
 * Serves the app's tools over MCP (Streamable HTTP):
 * `createApp({ plugins: [mcp({ name: 'shop', version: '1.0.0' })] })`.
 * The endpoint keeps no session: each request is answered by itself, with JSON. A tool call
 * becomes a request to the route with the caller's `Authorization` header, so middleware,
 * guards, validation and the response schema run as over HTTP. Needs `@modelcontextprotocol/sdk`.
 */
export function mcp(options: McpOptions): Plugin {
  const { path = '/mcp', name, version, instructions, forward = ['authorization'] } = options
  const protect = options.allowedOrigins !== undefined || options.allowedHosts !== undefined
  const maxBody = options.bodyLimit ?? 1024 * 1024
  return {
    name: 'mcp',
    setup(app) {
      const list = tools(app, options)
      const byName = new Map(list.map((tool) => [tool.name, tool]))
      const listed = list.map((tool) => ({
        name: tool.name,
        ...(tool.title ? { title: tool.title } : {}),
        description: tool.description,
        inputSchema: tool.inputSchema as { type: 'object' },
        ...(tool.outputSchema ? { outputSchema: tool.outputSchema as { type: 'object' } } : {}),
        annotations: tool.annotations,
      }))

      for (const handler of options.middleware ?? []) app.hono.use(path, handler)
      if (maxBody !== false) {
        app.hono.use(
          path,
          bodyLimit({
            maxSize: maxBody,
            // In the shape of the endpoint's other errors, which a client of MCP reads.
            onError: (c) =>
              c.json(
                {
                  jsonrpc: '2.0',
                  error: { code: -32600, message: 'The request body is too large.' },
                  id: null,
                },
                413,
              ),
          }),
        )
      }
      // The endpoint offers no stream of its own and keeps no session, so only POST is answered.
      app.hono.on(['GET', 'DELETE'], path, (c) =>
        c.json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }, 405, {
          allow: 'POST',
        }),
      )
      app.hono.post(path, async (c) => {
        // No session: a server and a transport for this request, as the SDK asks of a stateless endpoint.
        const server = new Server(
          { name, version },
          { capabilities: { tools: {} }, ...(instructions ? { instructions } : {}) },
        )
        server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: listed }))
        server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
          const tool = byName.get(request.params.name)
          if (!tool) throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${request.params.name}`)
          const headers: Record<string, string> = {}
          for (const header of forward) {
            const value = c.req.header(header)
            if (value !== undefined) headers[header] = value
          }
          const result = await tool.execute(request.params.arguments ?? {}, {
            headers,
            signal: extra.signal,
            env: c.env,
            from: c,
          })
          const text =
            result.data === undefined
              ? ''
              : typeof result.data === 'string'
                ? result.data
                : JSON.stringify(result.data)
          // An error is a result the model can read and act on: the problem document, with isError.
          return {
            content: [{ type: 'text' as const, text }],
            ...(result.isError ? { isError: true } : {}),
            ...(!result.isError && tool.outputSchema && isObject(result.data)
              ? { structuredContent: result.data }
              : {}),
          }
        })
        const transport = new WebStandardStreamableHTTPServerTransport({
          enableJsonResponse: true,
          ...(protect
            ? {
                enableDnsRebindingProtection: true,
                ...(options.allowedOrigins ? { allowedOrigins: options.allowedOrigins } : {}),
                ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
              }
            : {}),
        })
        await server.connect(transport)
        try {
          return await transport.handleRequest(c.req.raw)
        } finally {
          await server.close()
        }
      })
    },
  }
}

// MCP (Model Context Protocol): the routes marked with `@Tool()` as tools, with `@Resource()` and
// `@Prompt()` as resources and prompts, for an agent that
// connects to the app over HTTP (`mcp()`), or for an LLM SDK in the same process (`tools()`).
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { matchedRoutes } from 'hono/route'
import { App, type Plugin } from '../app.js'
import { inject } from '../di/inject.js'
import { bodyLimited, checkBodyLimit } from '../http/body-limit.js'
import { copyRequest } from '../http/copy-request.js'
import type { MethodDecorator } from '../http/decorators.js'
import type { GuardLike } from '../http/guards.js'
import { joinPath, type RouteInfo } from '../http/router.js'
import { createMetaKey, type MemberContext, setMemberMeta } from '../metadata.js'
import {
  describe,
  isObject,
  type JsonSchema,
  marked,
  nameOf,
  operationOf,
  type ToolsOptions,
} from './operation.js'
import { offerResourcesAndPrompts } from './resources.js'

export type { ToolsOptions } from './operation.js'
export {
  Prompt,
  type PromptMessage,
  type PromptOptions,
  Resource,
  type ResourceOptions,
} from './resources.js'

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

const DEFAULT_ANNOTATIONS: Record<string, ToolAnnotations> = {
  GET: { readOnlyHint: true },
  HEAD: { readOnlyHint: true },
  PUT: { readOnlyHint: false, idempotentHint: true },
  DELETE: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
}

/**
 * The app's tools: every route with `@Tool()`, with its JSON Schema and an `execute` that
 * calls the route. For an LLM SDK's tool runner in the same process; `mcp()` serves the
 * same list to agents elsewhere.
 */
export function tools(app: App, options: ToolsOptions = {}): ToolInfo[] {
  const list: ToolInfo[] = []
  const taken = new Map<string, RouteInfo>()

  for (const { route, marker: tool, where } of marked(app, TOOL, '@Tool()', options)) {
    const name = nameOf(route, tool.name, where)
    const first = taken.get(name)
    if (first) {
      throw new Error(
        `hino: two tools are named "${name}": ${describe(first)} and ${describe(route)}. Give one a \`name\`.`,
      )
    }
    taken.set(name, route)
    const operation = operationOf(app, route, where, options)
    const output = operation.outputSchema

    list.push({
      name,
      ...(tool.title ? { title: tool.title } : {}),
      description: tool.description,
      inputSchema: operation.inputSchema,
      // A result that is not an object, a list for example, is sent as text only.
      ...(output && output.type === 'object' ? { outputSchema: output } : {}),
      annotations: tool.annotations ?? DEFAULT_ANNOTATIONS[route.method] ?? { readOnlyHint: false },
      route,
      async execute(input, call) {
        const { contentType: _type, text: _text, ...result } = await operation.send(input, call)
        return result
      },
    })
  }
  return list
}

export interface McpOptions extends ToolsOptions {
  /** Where the endpoint is, under the app's prefix. Default `/mcp`. */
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
   * The `Origin` values a browser may call the endpoint from, or a function that returns `true`
   * for one. Default: none, so that no page can call it, also not one whose name was made to lead
   * to localhost. A request without an `Origin` passes: it is not from a browser.
   */
  allowedOrigins?: readonly string[] | ((origin: string, c: Context) => boolean)
  /** The `Host` values the endpoint answers to, with the port. Default: any. An empty list is none. */
  allowedHosts?: readonly string[]
  /** Guards in front of the endpoint, after the app's `guards`. As `guards` of a mounted router. */
  guards?: GuardLike[]
  /**
   * No guard runs in front of the endpoint, the app's included: anyone can read the names and schemas of
   * the tools. The guards of a tool's route run either way. As `public` of a mounted router.
   */
  public?: boolean
  /**
   * Hono middleware in front of the endpoint, after its guards. An endpoint that only its middleware
   * closes, for example `bearerAuth()`, is `public: true` as well.
   */
  middleware?: MiddlewareHandler[]
  /**
   * The largest request body, in bytes, that the endpoint and its guards read. The endpoint is not a
   * route of a controller, so `createApp({ bodyLimit })` does not cover it. Default 1 MB;
   * `false` for none.
   */
  bodyLimit?: number | false
}

/**
 * Serves the app's tools over MCP (Streamable HTTP):
 * `createApp({ plugins: [mcp({ name: 'shop', version: '1.0.0' })] })`.
 * The endpoint is a mounted router: the app's `guards` run in front of it unless it is `public`. It
 * keeps no session: each request is answered by itself, with JSON. A tool call becomes a request to
 * the route with the caller's `Authorization` header, so middleware, guards, validation and the
 * response schema run as over HTTP. Needs `@modelcontextprotocol/sdk`.
 */
export function mcp(options: McpOptions): Plugin {
  const { path = '/mcp', allowedOrigins = [], allowedHosts } = options
  const mayCall =
    typeof allowedOrigins === 'function'
      ? allowedOrigins
      : (origin: string) => allowedOrigins.includes(origin)
  const maxBody = options.bodyLimit ?? 1024 * 1024
  checkBodyLimit(maxBody, 'mcp({ bodyLimit })')
  const limit = maxBody === false ? undefined : bodyLimited(maxBody, tooLarge)

  const checked = new WeakSet<Context>()
  /** The origin, the host and the size of the body. Once for a request, wherever it comes to this first. */
  const check: MiddlewareHandler = async (c, next) => {
    if (checked.has(c)) return next()
    checked.add(c)
    // Here and not in the SDK, for which an empty list is no check at all.
    const [origin, host] = [c.req.header('origin'), c.req.header('host')]
    const wrong =
      allowedHosts && (host === undefined || !allowedHosts.includes(host))
        ? `Invalid Host header: ${host}`
        : origin !== undefined && !mayCall(origin, c)
          ? `Invalid Origin header: ${origin}. A page may call this when \`allowedOrigins\` of mcp() has its origin.`
          : undefined
    if (wrong !== undefined) {
      return c.json({ jsonrpc: '2.0', error: { code: -32000, message: wrong }, id: null }, 403)
    }
    return limit ? limit(c, next) : next()
  }

  // The path without the app's prefix, which a plugin is not told.
  const end = joinPath(path)
  return {
    name: 'mcp',
    mount: [
      {
        path,
        router: () => createRouter(inject(App), options, check, maxBody),
        guards: options.guards,
        public: options.public,
      },
    ],
    // In front of the guards, which may read the body or ask a database.
    route({ handlerName, path: at }) {
      if (handlerName !== '(mounted router)' || !(end === '/' || at.endsWith(end))) return undefined
      return {
        before: (c, next) =>
          // Another router may have a path that ends like this one, and this one has nothing below it.
          matchedRoutes(c).some(({ handler }) => handler === check) ? check(c, next) : next(),
      }
    },
  }
}

/** In the shape of the endpoint's other errors, which a client of MCP reads. */
const tooLarge = (c: Context) =>
  c.json(
    { jsonrpc: '2.0', error: { code: -32600, message: 'The request body is too large.' }, id: null },
    413,
  )

/** The endpoint itself, behind its guards. */
function createRouter(
  app: App,
  options: McpOptions,
  check: MiddlewareHandler,
  maxBody: number | false,
): Hono {
  const { name, version, instructions, forward = ['authorization'], middleware = [] } = options
  const list = tools(app, options)
  const byName = new Map(list.map((tool) => [tool.name, tool]))
  const offered = offerResourcesAndPrompts(app, options)
  const listed = list.map((tool) => ({
    name: tool.name,
    ...(tool.title ? { title: tool.title } : {}),
    description: tool.description,
    inputSchema: tool.inputSchema as { type: 'object' },
    ...(tool.outputSchema ? { outputSchema: tool.outputSchema as { type: 'object' } } : {}),
    annotations: tool.annotations,
  }))

  const router = new Hono()
  // By this the step in front of the guards knows the endpoint. It has run there, and does nothing here:
  // only where Hono has wrapped the handler, for an app of another copy of it, the check is made now.
  router.use('/', check)
  for (const handler of middleware) router.use('/', handler)
  // A guard and middleware may unpack the body, so the limit comes again.
  if (maxBody !== false) router.use('/', bodyLimited(maxBody, tooLarge, 'again'))
  // The endpoint offers no stream of its own and keeps no session, so only POST is answered.
  router.on(['GET', 'DELETE'], '/', (c) =>
    c.json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }, 405, {
      allow: 'POST',
    }),
  )
  router.post('/', async (c) => {
    // No session: a server and a transport for this request, as the SDK asks of a stateless endpoint.
    const server = new Server(
      { name, version },
      { capabilities: { tools: {}, ...offered.capabilities }, ...(instructions ? { instructions } : {}) },
    )
    /** What a call of a route takes from the client's request. */
    const callOf = (signal: AbortSignal): ToolCallOptions => {
      const headers: Record<string, string> = {}
      for (const header of forward) {
        const value = c.req.header(header)
        if (value !== undefined) headers[header] = value
      }
      return { headers, signal, env: c.env, from: c }
    }
    offered.register(server, callOf)
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: listed }))
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const tool = byName.get(request.params.name)
      if (!tool) throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${request.params.name}`)
      const result = await tool.execute(request.params.arguments ?? {}, callOf(extra.signal))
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
      // The limit above is the one; the SDK has its own, of 4 MB.
      maxRequestBodySize: Number.MAX_SAFE_INTEGER,
    })
    await server.connect(transport)
    try {
      const { raw, bodyCache } = c.req
      // Middleware has read the body through `c.req`, which keeps it: the SDK reads the request.
      const kept = raw.bodyUsed && Object.keys(bodyCache).length > 0
      const request = kept ? copyRequest(raw, { body: await c.req.arrayBuffer() }) : raw
      return await transport.handleRequest(request)
    } finally {
      await server.close()
    }
  })
  return router
}

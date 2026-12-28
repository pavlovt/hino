// MCP resources and prompts. Like a tool, each is a route: reading one is a request to it.
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import type { App } from '../app.js'
import type { MethodDecorator } from '../http/decorators.js'
import { createMetaKey, type MemberContext, setMemberMeta } from '../metadata.js'
import type { ToolCallOptions } from './index.js'
import {
  isObject,
  type JsonSchema,
  marked,
  nameOf,
  type Operation,
  operationOf,
  type Sent,
  type ToolsOptions,
} from './operation.js'

export interface ResourceOptions {
  /**
   * The resource's URI, such as `shop://products`, or a template with `{name}` for each
   * argument of the route: `shop://products/{id}`. A value is one segment: it has no `/`.
   */
  uri: string
  /** What the resource holds. */
  description: string
  /** Default: the controller's name without `Controller`, and the method. */
  name?: string
  title?: string
  /** Default: the type of the route's response. */
  mimeType?: string
}

export interface PromptOptions {
  /** As a tool's name. Default: the controller's name without `Controller`, and the method. */
  name?: string
  /** What the prompt is for. A person reads this to choose one. */
  description: string
  title?: string
}

/** One message of a prompt. A prompt's route returns a list of them, or one text of the user. */
export interface PromptMessage {
  role: 'user' | 'assistant'
  text: string
}

const RESOURCE = createMetaKey<ResourceOptions>('mcp.resource')
const PROMPT = createMetaKey<PromptOptions>('mcp.prompt')

/** Makes a `GET` route a resource that `mcp()` serves. */
export function Resource(options: ResourceOptions): MethodDecorator {
  return (_value, context) => setMemberMeta(context as MemberContext, RESOURCE, options)
}

/**
 * Makes a route a prompt that `mcp()` serves: its `params`, `query` and `body` are the
 * arguments, which are strings, and what it returns are the messages.
 */
export function Prompt(options: PromptOptions): MethodDecorator {
  return (_value, context) => setMemberMeta(context as MemberContext, PROMPT, options)
}

const MAX_URI = 2048
/** The code of MCP for a resource that is not there. The SDK has no name for it. */
const RESOURCE_NOT_FOUND = -32002

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** A template as a pattern, and the names of its variables. */
function compileTemplate(uri: string, where: string) {
  // Literal, name, literal, name, ..., literal.
  const parts = uri.split(/\{([\w-]+)\}/)
  const names: string[] = []
  let pattern = ''
  /** As `pattern`, where a value may have a character of the text behind it: `v1.2` in `{name}.json`. */
  let loose = ''
  for (let i = 0; i < parts.length; i += 2) {
    const literal = parts[i]!
    const last = i === parts.length - 1
    // Two variables side by side could be split in many ways; other forms of RFC 6570 are not read.
    if (/[{}]/.test(literal) || (literal === '' && i > 0 && !last)) {
      throw new Error(
        `hino: ${where}: "${uri}" is not a template that is read. Use {name}, with text between two of them.`,
      )
    }
    pattern += escaped(literal)
    loose += escaped(literal)
    if (last) break
    const name = parts[i + 1]!
    if (names.includes(name)) throw new Error(`hino: ${where}: "${uri}" has {${name}} twice.`)
    names.push(name)
    // A value ends where the text after it begins, so there is one way to match and no backtracking.
    // By its number: under the `u` flag most punctuation may not be written with a backslash.
    const next = parts[i + 2]!.codePointAt(0)
    pattern += `([^/?#${next === undefined ? '' : `\\u{${next.toString(16)}}`}]*)`
    // Still one way: the last value ends where the last text begins, any other at the first of the next.
    loose += i + 2 === parts.length - 1 ? '([^/?#]*)' : `((?:(?!${escaped(parts[i + 2]!)})[^/?#])*)`
  }
  return { pattern: new RegExp(`^${pattern}$`, 'u'), loose: new RegExp(`^${loose}$`, 'u'), names }
}

/** The value of a variable, or `undefined` for one that may not be a part of a path. */
function segmentOf(raw: string): string | undefined {
  try {
    const value = decodeURIComponent(raw)
    encodeURIComponent(value)
    // A route may join a parameter into a file path: `..%2F` must not arrive as `../`.
    return value === '' || value === '.' || value === '..' || /[/\\\0]/.test(value) ? undefined : value
  } catch {
    return undefined
  }
}

/** By the structure of the type: a spreadsheet has "xml" in its name and is not a text. */
const TEXT_TYPE = /^(?:text\/.+|application\/(?:json|xml)|[^/]+\/[^/]+\+(?:json|xml))$/i

const succeeded = ({ status }: Sent) => status >= 200 && status < 300

/** The route's refusal as an error of the protocol, with the problem document. */
function failed(sent: Sent): McpError {
  const { status, data } = sent
  const code =
    status === 400
      ? ErrorCode.InvalidParams
      : status === 404
        ? RESOURCE_NOT_FOUND
        : status < 500
          ? ErrorCode.InvalidRequest
          : ErrorCode.InternalError
  const said = isObject(data) ? [data.detail, data.title].find((text) => typeof text === 'string') : undefined
  const text = (said as string | undefined) ?? `The route answered ${status}`
  return new McpError(code, text, data)
}

function messagesOf(data: unknown) {
  const messages = typeof data === 'string' ? [{ role: 'user', text: data }] : data
  const valid =
    Array.isArray(messages) &&
    messages.every(
      (m: unknown) =>
        isObject(m) && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string',
    )
  if (!valid) {
    throw new McpError(
      ErrorCode.InternalError,
      'The route of a prompt returns a text, or a list of { role, text }.',
    )
  }
  return (messages as PromptMessage[]).map(({ role, text }) => ({
    role,
    content: { type: 'text' as const, text },
  }))
}

interface Resolved {
  options: ResourceOptions
  name: string
  operation: Operation
}

/** Reads the resources and prompts of the app, once, at boot. */
export function offerResourcesAndPrompts(app: App, options: ToolsOptions) {
  const fixed = new Map<string, Resolved>()
  const templates: Array<Resolved & ReturnType<typeof compileTemplate>> = []
  const uris = new Set<string>()

  for (const { route, marker, where } of marked(app, RESOURCE, '@Resource()', options)) {
    const { uri } = marker
    if (route.method !== 'GET') throw new Error(`hino: ${where}: a resource is read, so its route is a GET.`)
    if (!/^[a-z][a-z0-9+.-]*:/i.test(uri) || uri.length > MAX_URI) {
      throw new Error(`hino: ${where}: "${uri}" is not a URI: it starts with a scheme, such as "shop:".`)
    }
    if (uris.has(uri)) throw new Error(`hino: two resources have the URI "${uri}". ${where} is the second.`)
    uris.add(uri)
    const operation = operationOf(app, route, where, options)
    const resolved = { options: marker, name: nameOf(route, marker.name, where), operation }
    const template = compileTemplate(uri, where)
    const properties = Object.keys(operation.inputSchema.properties as object)
    const unknown = template.names.find((name) => !properties.includes(name))
    if (unknown !== undefined) {
      throw new Error(`hino: ${where}: {${unknown}} is not a path parameter or a query field of the route.`)
    }
    const required = (operation.inputSchema.required ?? []) as string[]
    const missing = required.find((name) => !template.names.includes(name))
    if (missing !== undefined) {
      throw new Error(`hino: ${where}: the route needs "${missing}", so the URI must have {${missing}}.`)
    }
    if (template.names.length === 0) fixed.set(uri, resolved)
    else templates.push({ ...resolved, ...template })
  }

  const prompts = new Map<string, { options: PromptOptions; args: object[]; operation: Operation }>()
  for (const { route, marker, where } of marked(app, PROMPT, '@Prompt()', options)) {
    const name = nameOf(route, marker.name, where)
    if (prompts.has(name)) {
      throw new Error(`hino: two prompts are named "${name}". ${where} is the second. Give one a \`name\`.`)
    }
    const operation = operationOf(app, route, where, options)
    const required = (operation.inputSchema.required ?? []) as string[]
    const args = Object.entries(operation.inputSchema.properties as Record<string, JsonSchema>).map(
      ([key, schema]) => {
        if (schema.type === 'object' || schema.type === 'array') {
          throw new Error(`hino: ${where}: the arguments of a prompt are strings, and "${key}" is not one.`)
        }
        return {
          name: key,
          ...(typeof schema.description === 'string' ? { description: schema.description } : {}),
          required: required.includes(key),
        }
      },
    )
    prompts.set(name, { options: marker, args, operation })
  }

  const describe = ({ options: o, name }: Resolved) => ({
    name,
    ...(o.title ? { title: o.title } : {}),
    description: o.description,
    ...(o.mimeType ? { mimeType: o.mimeType } : {}),
  })
  const listed = [...fixed].map(([uri, resource]) => ({ uri, ...describe(resource) }))
  const listedTemplates = templates.map((t) => ({ uriTemplate: t.options.uri, ...describe(t) }))
  const listedPrompts = [...prompts].map(([name, { options: o, args }]) => ({
    name,
    ...(o.title ? { title: o.title } : {}),
    description: o.description,
    arguments: args,
  }))

  /** The resource of a URI and the arguments that the URI gives. */
  const find = (uri: string): [Resolved, Record<string, string>] => {
    const notFound = () => new McpError(RESOURCE_NOT_FOUND, 'There is no such resource', { uri })
    if (uri.length > MAX_URI) throw new McpError(ErrorCode.InvalidParams, 'The URI is too long')
    const exact = fixed.get(uri)
    if (exact) return [exact, {}]
    // First those that match as they are, so that a URI keeps the resource it has had.
    for (const pattern of ['pattern', 'loose'] as const) {
      for (const template of templates) {
        const match = template[pattern].exec(uri)
        if (!match) continue
        const entries = template.names.map((name, i) => {
          const value = segmentOf(match[i + 1]!)
          if (value === undefined) {
            throw new McpError(ErrorCode.InvalidParams, `The value of {${name}} is empty or is a path`)
          }
          return [name, value] as const
        })
        return [template, Object.fromEntries(entries)]
      }
    }
    throw notFound()
  }

  const hasResources = uris.size > 0
  const hasPrompts = prompts.size > 0
  return {
    capabilities: {
      ...(hasResources ? { resources: {} } : {}),
      ...(hasPrompts ? { prompts: {} } : {}),
    },
    register(server: Server, callOf: (signal: AbortSignal) => ToolCallOptions): void {
      if (hasResources) {
        server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: listed }))
        server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({
          resourceTemplates: listedTemplates,
        }))
        server.setRequestHandler(ReadResourceRequestSchema, async (request, extra) => {
          const { uri } = request.params
          const [resource, input] = find(uri)
          const sent = await resource.operation.send(input, callOf(extra.signal))
          // A redirect to a sign-in page is not an empty document.
          if (!succeeded(sent)) throw failed(sent)
          const type = sent.contentType.split(';')[0]!.trim()
          // The body was read as text; other bytes would arrive broken.
          if (sent.text !== '' && !TEXT_TYPE.test(type)) {
            throw new McpError(ErrorCode.InternalError, `A resource is a text, and the route sent "${type}"`)
          }
          const mimeType = resource.options.mimeType ?? type
          return { contents: [{ uri, ...(mimeType ? { mimeType } : {}), text: sent.text }] }
        })
      }
      if (hasPrompts) {
        server.setRequestHandler(ListPromptsRequestSchema, () => ({ prompts: listedPrompts }))
        server.setRequestHandler(GetPromptRequestSchema, async (request, extra) => {
          const prompt = prompts.get(request.params.name)
          if (!prompt) {
            throw new McpError(ErrorCode.InvalidParams, `Unknown prompt: ${request.params.name}`)
          }
          const sent = await prompt.operation.send(request.params.arguments ?? {}, callOf(extra.signal))
          if (!succeeded(sent)) throw failed(sent)
          return { description: prompt.options.description, messages: messagesOf(sent.data) }
        })
      }
    },
  }
}

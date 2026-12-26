import type { Context } from 'hono'
import { INJECTABLE } from '../di/container.js'
import { Scope } from '../di/tokens.js'
import {
  type AbstractClass,
  createMetaKey,
  type MemberContext,
  type MetaKey,
  setClassMeta,
  setMemberMeta,
  updateClassMeta,
  updateMemberMeta,
} from '../metadata.js'
import type { GuardLike } from './guards.js'
import type { MiddlewareLike } from './middleware.js'
import type { HandlerInput, HandlerResult, RouteSchemas } from './schema.js'

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'ALL'

export interface RouteDefinition {
  method: HttpMethod
  path: string
  schemas: RouteSchemas
}

export interface ControllerMeta {
  prefix: string
  version?: string | string[]
}

export interface ControllerOptions {
  path?: string
  scope?: Scope
  /** The API version of every route of the controller. Needs `createApp({ versioning })`. */
  version?: string | string[]
}

export const CONTROLLER = createMetaKey<ControllerMeta>('controller')
export const ROUTES = createMetaKey<RouteDefinition[]>('routes')
export const MIDDLEWARE = createMetaKey<MiddlewareLike[]>('middleware')
export const GUARDS = createMetaKey<GuardLike[]>('guards')
export const HTTP_CODE = createMetaKey<number>('httpCode')
export const HEADERS = createMetaKey<Array<[name: string, value: string]>>('headers')
export const REDIRECT = createMetaKey<{ url: string; status: number }>('redirect')
export const SSE = createMetaKey<true>('sse')
export const SOCKET = createMetaKey<true>('socket')
export const RENDER = createMetaKey<string>('render')
export const BODY_LIMIT = createMetaKey<number | false>('bodyLimit')
export const VERSION = createMetaKey<string | string[]>('version')
export const CUSTOM = createMetaKey<Map<unknown, unknown>>('custom')

/** What a decorated class or method needs: the names of plugins, each with what to say when it is missing. */
export const NEEDS_PLUGIN = createMetaKey<ReadonlyMap<string, string | false>>('needsPlugin')

/** Metadata key set by `@Public()`. */
export const IS_PUBLIC_KEY = 'hino:public'
/** Metadata key set by `@Roles()`. */
export const ROLES_KEY = 'hino:roles'

type AnyMethod<This> = (this: This, ...args: any[]) => unknown

/** A decorator for methods. */
export type MethodDecorator = <This, V extends AnyMethod<This>>(
  value: V,
  context: ClassMethodDecoratorContext<This, V>,
) => void

/** A decorator that works on a controller class or on one of its methods. */
export interface ClassOrMethodDecorator {
  <T extends AbstractClass>(value: T, context: ClassDecoratorContext<T>): void
  <This, V extends AnyMethod<This>>(value: V, context: ClassMethodDecoratorContext<This, V>): void
}

type Target = ClassDecoratorContext | ClassMethodDecoratorContext

function update<T>(context: Target, key: MetaKey<T>, change: (current: T | undefined) => T): void {
  // `context` is missing under legacy decorators; the metadata functions then say what to change.
  if (context?.kind === 'class') updateClassMeta(context, key, change)
  else updateMemberMeta(context as MemberContext, key, change)
}

function classOrMethod(apply: (context: Target) => void): ClassOrMethodDecorator {
  return ((_value: unknown, context: Target) => apply(context)) as ClassOrMethodDecorator
}

/**
 * For a decorator that means nothing without its plugin, and must not be ignored without a
 * word: an app whose controllers have it, and whose `plugins` have none named `plugin`, does
 * not start. `why` names the decorator and what to add. `false` takes the need back.
 */
export function needsPlugin(context: Target, plugin: string, why: string | false): void {
  update(context, NEEDS_PLUGIN, (current) => new Map(current).set(plugin, why))
}

/** Decorators run bottom-up, so new values go in front to keep the order they are written in. */
function prepend<T>(key: MetaKey<T[]>, values: T[]): ClassOrMethodDecorator {
  return classOrMethod((context) => update(context, key, (current = []) => [...values, ...current]))
}

/** Marks a class as a controller. `@Controller('users')` or `@Controller({ path: 'users', scope })`. */
export function Controller(
  prefixOrOptions: string | ControllerOptions = '',
  options: { scope?: Scope } = {},
) {
  const prefix = typeof prefixOrOptions === 'string' ? prefixOrOptions : (prefixOrOptions.path ?? '')
  const scope =
    (typeof prefixOrOptions === 'object' ? prefixOrOptions.scope : undefined) ??
    options.scope ??
    Scope.DEFAULT
  const version = typeof prefixOrOptions === 'object' ? prefixOrOptions.version : undefined
  return <T extends AbstractClass>(_value: T, context: ClassDecoratorContext<T>): void => {
    setClassMeta(context, CONTROLLER, version === undefined ? { prefix } : { prefix, version })
    setClassMeta(context, INJECTABLE, { scope })
  }
}

function route(method: HttpMethod) {
  /**
   * @param path Path below the controller prefix. Hono syntax: `:id`, `:id{[0-9]+}`, `*`.
   * @param schemas Request and response schemas. The handler's first parameter must match them.
   */
  return <const S extends RouteSchemas = {}>(path = '', schemas?: S) =>
    <This, V extends (this: This, input: HandlerInput<S>, c: Context<any, any, any>) => HandlerResult<S>>(
      _value: V,
      context: ClassMethodDecoratorContext<This, V>,
    ): void => {
      updateMemberMeta(context as MemberContext, ROUTES, (current = []) => [
        { method, path, schemas: schemas ?? {} },
        ...current,
      ])
    }
}

export const Get = route('GET')
export const Post = route('POST')
export const Put = route('PUT')
export const Patch = route('PATCH')
export const Delete = route('DELETE')
export const Options = route('OPTIONS')
export const All = route('ALL')

/**
 * Attaches middleware to a controller or a route: Hono middleware, or a class with
 * `use(c, next)` that can inject services. Runs before guards.
 */
export function Use(...middleware: MiddlewareLike[]): ClassOrMethodDecorator {
  return prepend(MIDDLEWARE, middleware)
}

/** Attaches guards to a controller or a route. They run in order: global, controller, route. */
export function UseGuards(...guards: GuardLike[]): ClassOrMethodDecorator {
  return prepend(GUARDS, guards)
}

/** Stores a value that guards can read with `context.getMetadata(key)`. A route value wins over a controller value. */
export function SetMetadata(key: unknown, value: unknown): ClassOrMethodDecorator {
  return classOrMethod((context) => update(context, CUSTOM, (current) => new Map(current).set(key, value)))
}

declare const VALUE: unique symbol
/** The `KEY` of a decorator made with {@link createDecorator}: `getMetadata()` gives its value's type. */
export interface MetadataKey<T> {
  readonly [VALUE]: T
}

/** Creates a typed metadata decorator: `const Plan = createDecorator<'free' | 'pro'>()`, then `@Plan('pro')`. */
export function createDecorator<T>(key: unknown = Symbol('hino.decorator')) {
  const decorator = (value: T) => SetMetadata(key, value)
  decorator.KEY = key as MetadataKey<T>
  return decorator
}

/**
 * Opens a route, or every route of a controller, to everyone: no guards run for it, except
 * `webhookSignature()` of `hinojs/webhooks`, which checks who sent the request.
 */
export function Public(): ClassOrMethodDecorator {
  return SetMetadata(IS_PUBLIC_KEY, true)
}

/** Records the roles a route needs. hino does not know your users: read them in a guard with `ROLES_KEY`. */
export function Roles(...roles: string[]): ClassOrMethodDecorator {
  return SetMetadata(ROLES_KEY, roles)
}

/**
 * Sets the status of a successful response. Defaults: 201 for POST (200 on a `@Render()`
 * route), 204 for an empty result, else 200. A status without a body, such as 204, sends
 * none, whatever the handler returns. Not for `@Sse()`: a stream is a 200.
 */
export function HttpCode(status: number): MethodDecorator {
  return (_value, context) => setMemberMeta(context as MemberContext, HTTP_CODE, status)
}

/**
 * The largest request body, in bytes, that a route or every route of a controller accepts. A
 * larger one is answered with `413`. `false` is no limit. A route value wins over a controller
 * value, and both over `createApp({ bodyLimit })`.
 */
export function BodyLimit(bytes: number | false): ClassOrMethodDecorator {
  return classOrMethod((context) => update(context, BODY_LIMIT, () => bytes))
}

/**
 * The API version, or versions, of one route: `@Version('2')`. It replaces the controller's
 * version for that route. Needs `createApp({ versioning })`.
 */
export function Version(version: string | string[]): MethodDecorator {
  return (_value, context) => setMemberMeta(context as MemberContext, VERSION, version)
}

/** Adds a response header. */
export function Header(name: string, value: string): MethodDecorator {
  return (_value, context) =>
    updateMemberMeta(context as MemberContext, HEADERS, (current = []) => [
      [name, value] as [string, string],
      ...current,
    ])
}

/** A decorator for an `@Sse()` handler: it must return an async iterable, or a `Response`. */
export type SseDecorator = <
  This,
  V extends (
    this: This,
    ...args: any[]
  ) => AsyncIterable<unknown> | Response | Promise<AsyncIterable<unknown> | Response>,
>(
  value: V,
  context: ClassMethodDecoratorContext<This, V>,
) => void

/**
 * Makes a route a stream of server-sent events. The handler returns an async iterable,
 * usually by being an async generator; each value it yields is sent as one JSON event.
 *
 * The status and the headers go out with the first value, so that an error before it is an
 * ordinary HTTP error. Until then a client waits: where the first event may take long,
 * `yield ssePing` as soon as nothing can be refused any more.
 */
export function Sse(): SseDecorator {
  return (_value, context) => setMemberMeta(context as MemberContext, SSE, true)
}

/**
 * Makes a route a page: the handler returns the view's data, an object, and the response is
 * the view rendered with it, as `text/html`. The app needs a view renderer, such as the
 * `braceml()` plugin of `hinojs/braceml`. A handler can still return a `Response`, for a redirect.
 */
export function Render(view: string): MethodDecorator {
  return (_value, context) => setMemberMeta(context as MemberContext, RENDER, view)
}

/** Redirects instead of sending the handler's result. */
export function Redirect(url: string, status = 302): MethodDecorator {
  return (_value, context) => setMemberMeta(context as MemberContext, REDIRECT, { url, status })
}

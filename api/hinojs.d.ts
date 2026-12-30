// The public types of `hinojs`. Written by `pnpm api:update`: do not edit.

// export AbstractClass
type AbstractClass<T = unknown> = abstract new (...args: any[]) => T;

// export All
declare const All: <const S extends RouteSchemas = {}>(path?: string, schemas?: S) => <This, V extends (this: This, input: HandlerInput<S>, c: Context<any, any, any>) => HandlerResult<S>>(_value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export App
declare class App {
    readonly hono: Hono<any, any, any>;
    readonly container: Container;
    readonly logger: Logger;
    readonly _streams: Streams;
    readonly versioning: Versioning | undefined;
    readonly _aroundWork: AroundWork | undefined;
    readonly _backlogs: Set<Backlog>;
    _serving: boolean;
    _onDemand: boolean;
    _requireGuards: boolean;
    readonly _fieldClasses: Set<Class>;
    _platform: Platform | undefined;
    _crons: (() => Array<{
        name: string;
        expression: string;
        timezone: string | undefined;
    }>) | undefined;
    _closeFailed: boolean;
    _sockets: SocketsHost | undefined;
    _guardedPlaces: ReadonlyArray<readonly [place: string, pattern: string]>;
    readonly _exactMounts: WeakSet<MountInfo>;
    _validateResponses: boolean;
    _resolveError: (error: unknown, c: Context, logger: Logger) => ReturnType<typeof resolveError>;
    constructor(hono: Hono<any, any, any>, container: Container, logger: Logger, plugins: readonly Plugin[], streams: Streams, streamGrace: number, versioning?: Versioning);
    readonly fetch: (request: Request, env?: unknown, executionCtx?: unknown) => Response | Promise<Response>;
    request(input: string | Request | URL, init?: RequestInit, env?: unknown): Response | Promise<Response>;
    routes(): readonly RouteInfo[];
    mounts(): readonly MountInfo[];
    plainRoutes(): ReadonlyArray<{
        readonly method: string;
        readonly path: string;
    }>;
    routePattern(c: Context): string | undefined;
    whenRequestEnds(c: Context, done: (error?: unknown) => void | Promise<void>): void;
    get serving(): boolean;
    get onDemand(): boolean;
    get<T>(token: InjectionToken<T>): T;
    getAll<T>(token: InjectionToken<T>): T[];
    resolve<T>(token: InjectionToken<T>, c: Context): T;
    instances(): readonly unknown[];
    endStreams(): Promise<void>;
    endSockets(): Promise<void>;
    get closing(): boolean;
    beginShutdown(): void;
    close(signal?: string): Promise<void>;
    _beforeStop(drain: () => Promise<void>): void;
    _setRoutes(routes: readonly RouteInfo[]): void;
    _setMounts(mounts: readonly MountInfo[]): void;
    _owning<T>(register: () => T): T;
    _setStepsAt(stepsAt: (path: string) => MiddlewareHandler[]): void;
    _stepsAt(path: string): MiddlewareHandler[];
    _setHealthTimeout(ms: number): void;
    collects(claim: (cls: Class) => string | undefined): void;
    _claimed(cls: Class): string[];
    health(): Promise<{
        status: 'ok' | 'error';
        checks: Record<string, {
            status: 'up' | 'down';
            detail?: unknown;
        }>;
    }>;
}

// export AppOptions
interface AppOptions {
    controllers?: Class[];
    providers?: Provider[];
    guards?: GuardLike[];
    middleware?: MiddlewareLike[];
    mapError?: ErrorMapper | ErrorMapper[];
    renderProblem?: ProblemRenderer;
    plugins?: Plugin[];
    serve?: boolean | 'on-demand';
    prefix?: string;
    hono?: Hono<any, any, any>;
    logger?: LoggerLike | false;
    requireGuards?: boolean;
    mount?: Mount[];
    guardUnknownPaths?: boolean;
    trustProxy?: TrustProxy;
    validateResponses?: boolean;
    bodyLimit?: number | false;
    versioning?: Versioning;
    health?: boolean | HealthOptions;
    accessLog?: boolean | {
        skip?: (c: Context) => boolean;
    };
    streamGrace?: number;
}

// export AroundWork
type AroundWork = <T>(work: Work, run: () => Promise<T>) => Promise<T>;

// export BadGatewayException
declare class BadGatewayException extends BadGatewayException_base {
}

// export BadRequestException
declare class BadRequestException extends BadRequestException_base {
}

// export BodyLimit
declare function BodyLimit(bytes: number | false): ClassOrMethodDecorator;

// export CONTEXT
declare const CONTEXT: Token<Context<any, any, {}>>;

// export CanActivate
interface CanActivate {
    canActivate(context: ExecutionContext): boolean | Promise<boolean>;
}

// export CheckValueOptions
interface CheckValueOptions {
    status?: number;
    path?: string;
    in?: ValidationIssue['in'];
}

// export Class
type Class<T = unknown> = new (...args: any[]) => T;

// export ClassOrMethodDecorator
interface ClassOrMethodDecorator {
    <T extends AbstractClass>(value: T, context: ClassDecoratorContext<T>): void;
    <This, V extends AnyMethod<This>>(value: V, context: ClassMethodDecoratorContext<This, V>): void;
}

// export ClassProvider
interface ClassProvider<T = any> extends Multi {
    provide: InjectionToken<T>;
    useClass: Class<T>;
    scope?: Scope;
}

// export ConfigError
declare class ConfigError extends Error {
    readonly issues: ConfigIssue[];
    constructor(issues: ConfigIssue[], name: string);
}

// export ConfigIssue
interface ConfigIssue {
    path: string;
    message: string;
}

// export ConfigOptions
interface ConfigOptions {
    name?: string;
    source?: Record<string, unknown> | (() => Record<string, unknown>);
}

// export ConflictException
declare class ConflictException extends ConflictException_base {
}

// export ConsoleLogger
declare class ConsoleLogger extends Logger {
    constructor(options?: ConsoleLoggerOptions);
    isLevelEnabled(level: LogLevel): boolean;
    debug(message: string, fields?: LogFields): void;
    info(message: string, fields?: LogFields): void;
    warn(message: string, fields?: LogFields): void;
    error(message: string, fields?: LogFields): void;
}

// export ConsoleLoggerOptions
interface ConsoleLoggerOptions {
    level?: LogLevel;
    redact?: RegExp | false;
}

// export Container
declare class Container {
    constructor(hints?: {
        list?: string;
        notWaited?: string;
    });
    register(provider: Provider): this;
    ensure(cls: Class): this;
    has(token: InjectionToken): boolean;
    scopeOf(token: InjectionToken): Scope | undefined;
    instances(): readonly unknown[];
    classes(): Array<{
        cls: Class;
        scope: Scope;
    }>;
    watch(late: (cls: Class, scope: Scope) => void): void;
    init(): Promise<void>;
    resolveAll<T>(token: InjectionToken<T>, request?: RequestScope): T[];
    lazy<T>(token: InjectionToken<T>, request?: RequestScope): () => T;
    resolve<T>(token: InjectionToken<T>, options?: InjectOptions, request?: RequestScope): T;
    run<T>(fn: () => T): T;
}

// export ContextKey
interface ContextKey<T> {
    readonly name: string;
    set(c: Context, value: T): void;
    get(c: Context): T;
    find(c: Context): T | undefined;
}

// export Controller
declare function Controller(prefixOrOptions?: string | ControllerOptions, options?: {
    scope?: Scope;
}): <T extends AbstractClass>(_value: T, context: ClassDecoratorContext<T>) => void;

// export ControllerOptions
interface ControllerOptions {
    path?: string;
    scope?: Scope;
    version?: string | string[];
}

// export Delete
declare const Delete: <const S extends RouteSchemas = {}>(path?: string, schemas?: S) => <This, V extends (this: This, input: HandlerInput<S>, c: Context<any, any, any>) => HandlerResult<S>>(_value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export ErrorMapper
type ErrorMapper = (error: unknown, c: Context) => HttpException | Response | undefined;

// export EventLog
declare class EventLog<T> {
    constructor({ size }?: {
        size?: number;
    });
    get lastId(): string;
    add(data: T, event?: string): string;
    read(lastEventId: string | undefined, signal: AbortSignal, { filter, heartbeat }?: EventLogReadOptions<T>): AsyncGenerator<SseMessage<T> | SseId>;
    get _kept(): number;
    _forgetOldest(): void;
    _close(): void;
}

// export EventLogReadOptions
interface EventLogReadOptions<T> {
    filter?: (data: T, event: string | undefined) => boolean;
    heartbeat?: number;
}

// export EventLogs
declare class EventLogs<T> {
    constructor({ size, maxLogs, maxEvents }?: EventLogsOptions);
    lastId(key: string): string;
    add(key: string, data: T, event?: string): string;
    read(key: string, lastEventId: string | undefined, signal: AbortSignal, options?: EventLogReadOptions<T>): AsyncGenerator<SseMessage<T> | SseId>;
}

// export EventLogsOptions
interface EventLogsOptions {
    size?: number;
    maxLogs?: number;
    maxEvents?: number;
}

// export ExecutionContext
declare class ExecutionContext {
    readonly c: Context;
    readonly route: RouteInfo;
    readonly field?: ExecutionField | undefined;
    constructor(
    c: Context,
    route: RouteInfo, resolve: (token: InjectionToken, c: Context) => unknown,
    field?: ExecutionField | undefined);
    getClass(): Class;
    getHandler(): Function;
    getMetadata<T>(key: MetadataKey<T>): T | undefined;
    getMetadata<T = unknown>(key: unknown): T | undefined;
    get<T>(token: InjectionToken<T>): T;
}

// export ExecutionField
interface ExecutionField {
    readonly type: string;
    readonly name: string;
}

// export ExistingProvider
interface ExistingProvider<T = any> extends Multi {
    provide: InjectionToken<T>;
    useExisting: InjectionToken<T>;
}

// export FactoryProvider
interface FactoryProvider<T = any> extends Multi {
    provide: InjectionToken<T>;
    useFactory: () => T | Promise<T>;
    scope?: Scope;
}

// export ForbiddenException
declare class ForbiddenException extends ForbiddenException_base {
}

// export GatewayTimeoutException
declare class GatewayTimeoutException extends GatewayTimeoutException_base {
}

// export Get
declare const Get: <const S extends RouteSchemas = {}>(path?: string, schemas?: S) => <This, V extends (this: This, input: HandlerInput<S>, c: Context<any, any, any>) => HandlerResult<S>>(_value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export GoneException
declare class GoneException extends GoneException_base {
}

// export GuardFunction
type GuardFunction = (context: ExecutionContext) => boolean | Promise<boolean>;

// export GuardLike
type GuardLike = Class<CanActivate> | CanActivate | GuardFunction;

// export HandlerInput
interface HandlerInput<S extends RouteSchemas> {
    readonly params: Part<S, 'params', any>;
    readonly query: Part<S, 'query', any>;
    readonly headers: Part<S, 'headers', any>;
    readonly cookies: Part<S, 'cookies', any>;
    readonly body: Part<S, 'body', undefined>;
    readonly signal: AbortSignal;
}

// export HandlerResult
type HandlerResult<S extends RouteSchemas> = S extends {
    responses: infer R;
} ? MaybePromise<Replies<R> | Response | void | undefined> : unknown;

// export Header
declare function Header(name: string, value: string): MethodDecorator;

// export HealthIndicator
interface HealthIndicator {
    checkHealth(): unknown | Promise<unknown>;
}

// export HealthOptions
interface HealthOptions {
    path?: string;
    live?: string | boolean;
    ready?: string | boolean;
    timeout?: number;
}

// export HttpCode
declare function HttpCode(status: number): MethodDecorator;

// export HttpException
declare class HttpException extends Error {
    readonly status: number;
    readonly detail: string | undefined;
    readonly type: string;
    readonly headers: Record<string, string> | undefined;
    readonly extensions: Record<string, unknown>;
    constructor(response: string | Record<string, unknown>, status: number, options?: HttpExceptionOptions);
    getStatus(): number;
    getResponse(): ProblemDetails;
}

// export HttpExceptionOptions
interface HttpExceptionOptions {
    cause?: unknown;
    type?: string;
    headers?: Record<string, string>;
}

// export HttpMethod
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'ALL';

// export IS_PUBLIC_KEY
declare const IS_PUBLIC_KEY = "hino:public";

// export InjectOptions
interface InjectOptions {
    optional?: boolean;
}

// export Injectable
declare function Injectable(options?: InjectableOptions): <T extends AbstractClass>(_value: T, context: ClassDecoratorContext<T>) => void;

// export InjectableOptions
interface InjectableOptions {
    scope?: Scope;
}

// export InjectionToken
type InjectionToken<T = unknown> = AbstractClass<T> | Token<T>;

// export Input
interface Input<S extends RouteSchemas = {}> {
    readonly params: Part<S, 'params', Record<string, string>>;
    readonly query: Part<S, 'query', Record<string, string>>;
    readonly headers: Part<S, 'headers', Record<string, string>>;
    readonly cookies: Part<S, 'cookies', Record<string, string>>;
    readonly body: Part<S, 'body', undefined>;
    readonly signal: AbortSignal;
    readonly '~schemas'?: S;
}

// export InternalServerErrorException
declare class InternalServerErrorException extends InternalServerErrorException_base {
}

// export LogFields
type LogFields = Record<string, unknown>;

// export LogLevel
type LogLevel = 'debug' | 'info' | 'warn' | 'error';

// export Logger
declare abstract class Logger {
    abstract debug(message: string, fields?: LogFields): void;
    abstract info(message: string, fields?: LogFields): void;
    abstract warn(message: string, fields?: LogFields): void;
    abstract error(message: string, fields?: LogFields): void;
    isLevelEnabled(_level: LogLevel): boolean;
    child(fields: LogFields): Logger;
    forRequest(c: Context<any, any, any>): Logger;
}

// export LoggerLike
interface LoggerLike {
    debug(message: string, fields?: LogFields): void;
    info(message: string, fields?: LogFields): void;
    warn(message: string, fields?: LogFields): void;
    error(message: string, fields?: LogFields): void;
    isLevelEnabled?(level: LogLevel): boolean;
}

// export MemberContext
interface MemberContext extends MetaContext {
    readonly name: string | symbol;
    readonly kind: string;
    readonly static?: boolean;
    readonly private?: boolean;
}

// export MetaContext
interface MetaContext {
    readonly metadata: DecoratorMetadata;
}

// export MetaKey
type MetaKey<T> = symbol & {
    readonly [metaType]?: T;
};

// export MetadataKey
interface MetadataKey<T> {
    readonly [VALUE]: T;
}

// export MethodDecorator
type MethodDecorator = <This, V extends AnyMethod<This>>(value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export MethodNotAllowedException
declare class MethodNotAllowedException extends MethodNotAllowedException_base {
}

// export Middleware
interface Middleware {
    use(c: Context, next: Next): MiddlewareResult | Promise<MiddlewareResult>;
}

// export MiddlewareLike
type MiddlewareLike = MiddlewareHandler | Class<Middleware>;

// export Mount
interface Mount {
    path: string;
    router: Hono<any, any, any> | (() => Hono<any, any, any> | Promise<Hono<any, any, any>>);
    guards?: GuardLike[];
    public?: boolean;
}

// export MountInfo
interface MountInfo {
    readonly path: string;
    readonly public: boolean;
    readonly guards: readonly GuardLike[];
    readonly routes: ReadonlyArray<{
        readonly method: string;
        readonly path: string;
    }>;
}

// export NotAcceptableException
declare class NotAcceptableException extends NotAcceptableException_base {
}

// export NotFoundException
declare class NotFoundException extends NotFoundException_base {
}

// export NotImplementedException
declare class NotImplementedException extends NotImplementedException_base {
}

// export OnApplicationBootstrap
interface OnApplicationBootstrap {
    onApplicationBootstrap(): void | Promise<void>;
}

// export OnApplicationShutdown
interface OnApplicationShutdown {
    onApplicationShutdown(signal?: string): void | Promise<void>;
}

// export OnRequestEnd
interface OnRequestEnd {
    onRequestEnd(error?: unknown): void | Promise<void>;
}

// export Options
declare const Options: <const S extends RouteSchemas = {}>(path?: string, schemas?: S) => <This, V extends (this: This, input: HandlerInput<S>, c: Context<any, any, any>) => HandlerResult<S>>(_value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export Patch
declare const Patch: <const S extends RouteSchemas = {}>(path?: string, schemas?: S) => <This, V extends (this: This, input: HandlerInput<S>, c: Context<any, any, any>) => HandlerResult<S>>(_value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export PayloadTooLargeException
declare class PayloadTooLargeException extends PayloadTooLargeException_base {
}

// export Plugin
interface Plugin {
    name: string;
    providers?: Provider[];
    controllers?: Class[];
    middleware?: MiddlewareLike[];
    mount?: Mount[];
    mapError?: ErrorMapper | ErrorMapper[];
    route?(route: RouteInfo, app: App): RouteSteps | undefined;
    readsAddress?: boolean;
    aroundRequest?(c: Context, next: Next, app: App): void | Promise<void>;
    aroundWork?: AroundWork;
    logFields?(): LogFields | undefined;
    setup?(app: App): void | Promise<void>;
    start?(app: App): void | Promise<void>;
    startOnDemand?(app: App): void | Promise<void>;
    stop?(app: App): void | Promise<void>;
}

// export Post
declare const Post: <const S extends RouteSchemas = {}>(path?: string, schemas?: S) => <This, V extends (this: This, input: HandlerInput<S>, c: Context<any, any, any>) => HandlerResult<S>>(_value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export ProblemDetails
interface ProblemDetails {
    type: string;
    title: string;
    status: number;
    detail?: string;
    [extension: string]: unknown;
}

// export ProblemRenderer
type ProblemRenderer = (problem: ProblemDetails, c: Context, error: unknown) => Response | undefined;

// export Provider
type Provider<T = any> = Class<T> | ValueProvider<T> | ClassProvider<T> | FactoryProvider<T> | ExistingProvider<T>;

// export Public
declare function Public(): ClassOrMethodDecorator;

// export Put
declare const Put: <const S extends RouteSchemas = {}>(path?: string, schemas?: S) => <This, V extends (this: This, input: HandlerInput<S>, c: Context<any, any, any>) => HandlerResult<S>>(_value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export ROLES_KEY
declare const ROLES_KEY = "hino:roles";

// export Redirect
declare function Redirect(url: string, status?: number): MethodDecorator;

// export Render
declare function Render(view: string): MethodDecorator;

// export Reply
declare class Reply<Status extends number = number, Value = unknown> {
    readonly status: Status;
    readonly value: Value;
    constructor(status: Status, value: Value);
}

// export RequestScope
interface RequestScope {
    context: Context;
    instances: Map<InjectionToken, unknown>;
    ended?: boolean;
    told?: number;
    over?: boolean;
    held?: boolean;
    released?: Array<(error?: unknown) => void | Promise<void>>;
}

// export RequestTimeoutException
declare class RequestTimeoutException extends RequestTimeoutException_base {
}

// export Roles
declare function Roles(...roles: string[]): ClassOrMethodDecorator;

// export RouteInfo
interface RouteInfo {
    readonly method: HttpMethod;
    readonly path: string;
    readonly controller: Class;
    readonly handlerName: string | symbol;
    readonly handler: Function;
    readonly schemas: RouteSchemas;
    readonly guards: readonly GuardLike[];
    readonly middleware: readonly MiddlewareLike[];
    readonly kind: 'json' | 'sse' | 'view' | 'socket';
    readonly view?: string | undefined;
    readonly version: string | undefined;
    readonly bodyLimit: number | undefined;
    readonly public: boolean;
    readonly status: number;
    readonly emptyStatus: number;
    readonly headers: ReadonlyArray<readonly [name: string, value: string]>;
    readonly redirect: {
        readonly url: string;
        readonly status: number;
    } | undefined;
    readonly metadata: ReadonlyMap<unknown, unknown>;
    readonly problems?: Readonly<Record<number, string>> | undefined;
}

// export RouteSchemas
interface RouteSchemas {
    params?: StandardSchemaV1;
    query?: StandardSchemaV1;
    headers?: StandardSchemaV1;
    cookies?: StandardSchemaV1;
    body?: StandardSchemaV1;
    response?: StandardSchemaV1;
    responses?: {
        readonly [status: number]: StandardSchemaV1 | null;
    };
    receive?: {
        readonly [event: string]: StandardSchemaV1;
    };
    send?: {
        readonly [event: string]: StandardSchemaV1;
    };
}

// export RouteSteps
interface RouteSteps {
    before?: MiddlewareHandler;
    afterGuards?: (c: Context) => void | Promise<void>;
    afterValidation?: (c: Context, input: ValidatedInput) => void | Promise<void>;
    problems?: Readonly<Record<number, string>>;
}

// export Scope
declare const Scope: {
    readonly DEFAULT: 'singleton';
    readonly REQUEST: 'request';
    readonly TRANSIENT: 'transient';
};
type Scope = (typeof Scope)[keyof typeof Scope];

// export ServiceUnavailableException
declare class ServiceUnavailableException extends ServiceUnavailableException_base {
}

// export SetMetadata
declare function SetMetadata(key: unknown, value: unknown): ClassOrMethodDecorator;

// export SilentLogger
declare class SilentLogger extends Logger {
    debug(): void;
    info(): void;
    warn(): void;
    error(): void;
    isLevelEnabled(level: LogLevel): boolean;
    child(): Logger;
}

// export Sse
declare function Sse(): SseDecorator;

// export SseDecorator
type SseDecorator = <This, V extends (this: This, ...args: any[]) => AsyncIterable<unknown> | Response | Promise<AsyncIterable<unknown> | Response>>(value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export SseId
(type only)
declare class SseId {
    constructor(id: string);
    get id(): string;
}

// export SseMessage
declare class SseMessage<T = unknown> {
    readonly data: T;
    readonly event?: string | undefined;
    readonly id?: string | undefined;
    readonly retry?: number | undefined;
    constructor(data: T, event?: string | undefined, id?: string | undefined, retry?: number | undefined);
}

// export SsePing
(type only)
declare class SsePing {
    static is(value: unknown): value is SsePing;
}

// export Token
declare class Token<T> {
    readonly name: string;
    readonly factory?: (() => T) | undefined;
    readonly __type?: T;
    constructor(name: string,
    factory?: (() => T) | undefined);
    toString(): string;
}

// export TooManyRequestsException
declare class TooManyRequestsException extends TooManyRequestsException_base {
}

// export TrustProxy
type TrustProxy = number | readonly string[];

// export UnauthorizedException
declare class UnauthorizedException extends UnauthorizedException_base {
}

// export UnprocessableEntityException
declare class UnprocessableEntityException extends UnprocessableEntityException_base {
}

// export UnsupportedMediaTypeException
declare class UnsupportedMediaTypeException extends UnsupportedMediaTypeException_base {
}

// export Use
declare function Use(...middleware: MiddlewareLike[]): ClassOrMethodDecorator;

// export UseGuards
declare function UseGuards(...guards: GuardLike[]): ClassOrMethodDecorator;

// export VIEW_RENDERER
declare const VIEW_RENDERER: import(".").Token<ViewRenderer>;

// export ValidatedInput
interface ValidatedInput {
    readonly params: unknown;
    readonly query: unknown;
    readonly headers: unknown;
    readonly cookies: unknown;
    readonly body: unknown;
}

// export ValidationException
declare class ValidationException extends BadRequestException {
    readonly issues: ValidationIssue[];
    readonly status: number;
    constructor(issues: ValidationIssue[], options?: {
        status?: number;
    });
}

// export ValidationIssue
interface ValidationIssue {
    in: 'params' | 'query' | 'headers' | 'cookies' | 'body';
    path: string;
    message: string;
}

// export ValueProvider
interface ValueProvider<T = any> extends Multi {
    provide: InjectionToken<T>;
    useValue: T;
}

// export Version
declare function Version(version: string | string[]): MethodDecorator;

// export Versioning
type Versioning = ({
    type: 'path';
    prefix?: string;
} | {
    type: 'header';
    header: string;
} | {
    type: 'media-type';
    key?: string;
}) & {
    defaultVersion?: string | string[];
};

// export ViewRenderer
interface ViewRenderer {
    render(view: string, data: Record<string, unknown>, c: Context): string | Promise<string>;
    check?(view: string): void | Promise<void>;
    errorView?(status: number): string | undefined;
}

// export Work
interface Work {
    readonly kind: string;
    readonly name: string;
    readonly detached: boolean;
    readonly headers?: Record<string, string> | undefined;
    readonly details?: Readonly<Record<string, string | number | undefined>>;
}

// export checkValue
declare function checkValue<S extends StandardSchemaV1>(schema: S, value: unknown, options?: CheckValueOptions): StandardSchemaV1.InferOutput<S>;

// export checkValueAsync
declare function checkValueAsync<S extends StandardSchemaV1>(schema: S, value: unknown, options?: CheckValueOptions): Promise<StandardSchemaV1.InferOutput<S>>;

// export clientAddress
declare function clientAddress(c: Context): string | undefined;

// export createApp
declare function createApp(options?: AppOptions): Promise<App>;

// export createConfig
declare function createConfig<S extends StandardSchemaV1>(schema: S, options?: ConfigOptions): Token<StandardSchemaV1.InferOutput<S>>;

// export createContextKey
declare function createContextKey<T>(name: string): ContextKey<T>;

// export createDecorator
declare function createDecorator<T>(key?: unknown): {
    (value: T): ClassOrMethodDecorator;
    KEY: MetadataKey<T>;
};

// export createMetaKey
declare function createMetaKey<T>(name: string): MetaKey<T>;

// export createToken
declare function createToken<T>(name: string, options?: {
    factory?: () => T;
}): Token<T>;

// export getClassMeta
declare function getClassMeta<T>(cls: AbstractClass, key: MetaKey<T>): T | undefined;

// export getMemberMeta
declare function getMemberMeta<T>(cls: AbstractClass, member: string | symbol, key: MetaKey<T>): T | undefined;

// export getMembersWith
declare function getMembersWith<T>(cls: AbstractClass, key: MetaKey<T>): Array<[name: string | symbol, value: T]>;

// export inject
declare const inject: typeof injectOne & {
    lazy: typeof lazy;
};

// export injectAll
declare function injectAll<T>(token: InjectionToken<T>): T[];

// export keepRawBody
declare const keepRawBody: MiddlewareHandler;

// export needsPlugin
declare function needsPlugin(context: Target, plugin: string, why: string | false): void;

// export parseConfig
declare function parseConfig<S extends StandardSchemaV1>(schema: S, options?: ConfigOptions): StandardSchemaV1.InferOutput<S>;

// export problemResponse
declare function problemResponse(problem: ProblemDetails, headers?: Record<string, string>): Response;

// export rawBody
declare function rawBody(c: Context): Promise<Uint8Array>;

// export renderError
declare function renderError(error: unknown, c: Context, logger: Logger, mapError?: ErrorMapper, renderProblem?: ProblemRenderer): Response;

// export reply
declare function reply<const Status extends number>(status: Status): Reply<Status, undefined>;
declare function reply<const Status extends number, Value>(status: Status, value: Value): Reply<Status, Value>;

// export resolveError
declare function resolveError(error: unknown, c: Context, logger: Logger, mapError?: ErrorMapper): Response | {
    problem: ProblemDetails;
    headers: Record<string, string> | undefined;
    error: unknown;
};

// export routeOf
declare function routeOf(c: Context): RouteInfo | undefined;

// export sendProblem
declare function sendProblem(problem: ProblemDetails, headers: Record<string, string> | undefined, c: Context, logger: Logger, renderProblem?: ProblemRenderer, error?: unknown): Response;

// export setClassMeta
declare function setClassMeta<T>(context: MetaContext, key: MetaKey<T>, value: T): void;

// export setMemberMeta
declare function setMemberMeta<T>(context: MemberContext, key: MetaKey<T>, value: T): void;

// export sse
declare function sse<T>(message: {
    data: T;
    event?: string;
    id?: string | number;
    retry?: number;
}): SseMessage<T>;

// export ssePing
declare const ssePing: SsePing;

// export titleFor
declare function titleFor(status: number): string;

// export updateClassMeta
declare function updateClassMeta<T>(context: MetaContext, key: MetaKey<T>, update: (current: T | undefined) => T): void;

// export updateMemberMeta
declare function updateMemberMeta<T>(context: MemberContext, key: MetaKey<T>, update: (current: T | undefined) => T): void;

// internal AnyMethod
type AnyMethod<This> = (this: This, ...args: any[]) => unknown;

// internal Backlog
type Backlog = {
    kind: 'queue';
    name: string;
    system: string;
    read(): Promise<QueueCounts>;
} | {
    kind: 'outbox';
    read(): Promise<OutboxCounts[]>;
};

// internal BadGatewayException_base
declare const BadGatewayException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal BadRequestException_base
declare const BadRequestException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal ConflictException_base
declare const ConflictException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal ForbiddenException_base
declare const ForbiddenException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal GatewayTimeoutException_base
declare const GatewayTimeoutException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal GoneException_base
declare const GoneException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal InternalServerErrorException_base
declare const InternalServerErrorException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal MaybePromise
type MaybePromise<T> = T | Promise<T>;

// internal Message
type Message = string | Record<string, unknown>;

// internal MethodNotAllowedException_base
declare const MethodNotAllowedException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal MiddlewareResult
type MiddlewareResult = Response | void;

// internal Multi
interface Multi {
    multi?: boolean;
}

// internal NotAcceptableException_base
declare const NotAcceptableException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal NotFoundException_base
declare const NotFoundException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal NotImplementedException_base
declare const NotImplementedException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal OpenStream
interface OpenStream {
    readonly controller: AbortController;
    stop(): void;
    readonly done: Promise<void>;
}

// internal Opening
interface Opening {
    opened(wire: Wire): void;
    abandoned(): void;
}

// internal OutboxCounts
interface OutboxCounts {
    kind: string;
    waiting: number;
    age: number;
}

// internal Part
type Part<S, K extends string, Fallback> = S extends Record<K, infer V> ? V extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<V> : Fallback : Fallback;

// internal PayloadTooLargeException_base
declare const PayloadTooLargeException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal Platform
interface Platform {
    checkCron(job: string, expression: string, timezone: string | undefined): void;
    normalCron(expression: string): string;
    scheduled?: (expression: string, scheduledFor: Date) => Promise<void>;
    queue?: (batch: unknown) => Promise<unknown>;
    readonly sockets?: 'here' | SocketsElsewhere;
}

// internal QueueCounts
interface QueueCounts {
    waiting: number;
    delayed: number;
    active?: number;
    failed?: number;
}

// internal Replies
type Replies<R> = {
    [K in keyof R & number]: Reply<K, R[K] extends StandardSchemaV1 ? StandardSchemaV1.InferInput<R[K]> : undefined>;
}[keyof R & number];

// internal RequestTimeoutException_base
declare const RequestTimeoutException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal ServiceUnavailableException_base
declare const ServiceUnavailableException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal SocketsElsewhere
interface SocketsElsewhere {
    send(route: string, room: string | null, except: readonly string[], frame: string): Promise<void>;
    disconnect(caller: string): Promise<void>;
}

// internal SocketsHost
interface SocketsHost {
    readonly maxMessage: number;
    readonly maxBuffered: number;
    refusesOrigin(request: Request): boolean;
    serve(upgrade: Upgrade): void;
    end(grace: number): Promise<void>;
    idle(): Promise<void>;
    deliver(route: string, room: string | null, except: readonly unknown[], frame: string): void;
    signOut(caller: string): void;
}

// internal Streams
declare class Streams {
    constructor(grace: number);
    starting(): () => void;
    prepare(c: Context): void;
    controllerOf(c: Context): AbortController;
    add(stream: OpenStream): void;
    release(finish: () => unknown, c: Context, logger: Logger): Promise<void>;
    end(): Promise<void>;
}

// internal Target
type Target = ClassDecoratorContext | ClassMethodDecoratorContext;

// internal TooManyRequestsException_base
declare const TooManyRequestsException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal UnauthorizedException_base
declare const UnauthorizedException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal UnprocessableEntityException_base
declare const UnprocessableEntityException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal UnsupportedMediaTypeException_base
declare const UnsupportedMediaTypeException_base: {
    new (message?: Message, options?: HttpExceptionOptions): {
        readonly status: number;
        readonly detail: string | undefined;
        readonly type: string;
        readonly headers: Record<string, string> | undefined;
        readonly extensions: Record<string, unknown>;
        getStatus(): number;
        getResponse(): ProblemDetails;
        name: string;
        message: string;
        stack?: string;
        cause?: unknown;
    };
    captureStackTrace(targetObject: object, constructorOpt?: Function): void;
    prepareStackTrace(err: Error, stackTraces: NodeJS.CallSite[]): any;
    stackTraceLimit: number;
};

// internal Upgrade
type Upgrade = (c: Context, opening: Opening) => Response | undefined | Promise<Response | undefined>;

// internal VALUE
declare const VALUE: unique symbol;

// internal Wire
interface Wire {
    send(text: string): void;
    readonly buffered: number;
    close(code: number, reason: string): void;
    cut(): void;
    ping(): void;
    pause(): void;
    resume(): void;
    onMessage: (text: string | undefined) => void;
    onPong: () => void;
    onClose: (code: number, reason: string) => void;
}

// internal injectOne
declare function injectOne<T>(token: InjectionToken<T>): T;
declare function injectOne<T>(token: InjectionToken<T>, options: InjectOptions & {
    optional: true;
}): T | undefined;

// internal lazy
declare function lazy<T>(token: InjectionToken<T>): () => T;

// internal metaType
declare const metaType: unique symbol;

// external Context from 'hono'

// external Hono from 'hono'

// external MiddlewareHandler from 'hono'

// external Next from 'hono'

// external StandardSchemaV1 from '@standard-schema/spec'

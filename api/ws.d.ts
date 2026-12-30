// The public types of `hinojs/ws`. Written by `pnpm api:update`: do not edit.

// export Connection
interface Connection<S extends RouteSchemas = {}> {
    readonly id: string;
    readonly c: Context;
    send<E extends keyof Events<S, 'send'> & string>(event: E, ...data: DataOf<In<Events<S, 'send'>[E]>>): Promise<void>;
    join(room: string): void;
    leave(room: string): void;
    readonly rooms: ReadonlySet<string>;
    room(name: string): Room<S>;
    onClose(done: (closed: {
        code: number;
        reason: string;
    }) => void | Promise<void>): void;
    close(code?: number, reason?: string): void;
    readonly '~schemas'?: S;
}

// export Handlers
type Handlers<S extends RouteSchemas> = {
    [E in keyof Events<S, 'receive'>]: (data: Out<Events<S, 'receive'>[E]>) => void | Promise<void>;
};

// export Room
interface Room<S extends RouteSchemas = {}> {
    send<E extends keyof Events<S, 'send'> & string>(event: E, ...data: DataOf<In<Events<S, 'send'>[E]>>): Promise<void>;
    except(socket: Connection<any>): Room<S>;
}

// export Socket
declare function Socket<const S extends RouteSchemas = {}>(path?: string, schemas?: S): <This, V extends (this: This, input: HandlerInput<S>, socket: Connection<S>) => SocketResult<S> | Promise<SocketResult<S>>>(_value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export SocketRoute
interface SocketRoute<S extends RouteSchemas = {}> {
    room(name: string): Room<S>;
    all(): Room<S>;
}

// export SocketSchemas
type SocketSchemas<F> = F extends (...args: infer A) => unknown ? A extends [unknown, infer Second, ...unknown[]] ? 0 extends 1 & Second ? never : Second extends Connection<any> ? NonNullable<Second['~schemas']> : never : never : never;

// export Sockets
declare class Sockets {
    constructor(hub: Hub);
    of<C extends object, M extends SocketMethods<C>>(controller: Class<C>, method: M): SocketRoute<SocketSchemas<C[M]>>;
    disconnect(caller: string | number): Promise<void>;
}

// export SocketsOptions
interface SocketsOptions {
    origins?: readonly string[] | ((origin: string, c: Context) => boolean);
    caller?: (c: Context) => CallerId | Promise<CallerId>;
    transport?: EventTransport;
    maxMessage?: number;
    rate?: {
        limit: number;
        window: number;
    } | false;
    maxPerCaller?: number;
    maxBuffered?: number;
    maxAge?: number | false;
}

// export sockets
declare function sockets(options?: SocketsOptions): Plugin;

// internal CallerId
type CallerId = string | number | null | undefined;

// internal Closed
interface Closed {
    code: number;
    reason: string;
}

// internal Conn
declare class Conn implements Opening {
    readonly kind: Kind;
    readonly path: string;
    readonly c: Context;
    readonly caller: string;
    readonly id: `${string}-${string}-${string}-${string}-${string}`;
    readonly rooms: Set<string>;
    constructor(hub: Hub, kind: Kind,
    path: string, c: Context,
    caller: string);
    get signal(): AbortSignal;
    get ended(): boolean;
    handle(handlers: Record<string, Handler>): void;
    send(event: string, data?: unknown): Promise<void>;
    join(room: string): void;
    leave(room: string): void;
    room(name: string): {
        send: (event: string, data?: unknown) => Promise<void>;
        except: (conn: {
            readonly id: string;
        }) =>  any;
    };
    onClose(done: (closed: Closed) => unknown): void;
    close(code?: number, reason?: string): void;
    write(frame: string): void;
    opened(wire: Wire): void;
    abandoned(): void;
    signOut(): void;
    shut(code: number, reason: string, wait?: number): void;
    cut(): void;
    finish(code: number, reason: string): void;
    check(now: number): void;
}

// internal DataOf
type DataOf<T> = undefined extends T ? [data?: T] : [data: T];

// internal EventTransport
interface EventTransport {
    publish(message: string): void | Promise<void>;
    subscribe(receive: (message: string) => void, onError?: (error: unknown) => void): (() => unknown) | Promise<() => unknown>;
}

// internal Events
type Events<S, K extends 'receive' | 'send'> = 0 extends 1 & S ? any : S extends Record<K, infer M> ? M : {};

// internal Handler
type Handler = (data: unknown) => unknown;

// internal Handlers
type Handlers = Record<string | symbol, (input?: unknown, second?: unknown) => unknown>;

// internal Hub
declare class Hub implements SocketsHost {
    readonly app: App;
    readonly settings: Settings;
    constructor(app: App, settings: Settings);
    get maxMessage(): number;
    get maxBuffered(): number;
    refusesOrigin(request: Request): boolean;
    serve(upgrade: Upgrade): void;
    sendTo(elsewhere: SocketsElsewhere): void;
    steps(route: RouteInfo): InnerSteps;
    kind(controller: Class, method: string | symbol): Kind;
    drop(conn: Conn): void;
    refuse(conn: Conn): void;
    enter(conn: Conn, room: string): void;
    exit(conn: Conn, room: string): void;
    track(work: Promise<unknown>): void;
    encoded(kind: Kind, event: string, data: unknown, write: (frame: string) => void | Promise<void>): Promise<void>;
    room(kind: Kind, name: string | undefined, except?: readonly string[]): {
        send: (event: string, data?: unknown) => Promise<void>;
        except: (conn: {
            readonly id: string;
        }) => {
            send: (event: string, data?: unknown) => Promise<void>;
            except: (conn: {
                readonly id: string;
            }) =>  any;
        };
    };
    deliver(route: string, room: string | null, except: readonly unknown[], frame: string): void;
    disconnect(caller: CallerId): Promise<void>;
    signOut(caller: string): void;
    connect(): Promise<void>;
    leave(): Promise<void>;
    end(grace: number): Promise<void>;
    idle(): Promise<void>;
}

// internal In
type In<T> = T extends StandardSchemaV1 ? StandardSchemaV1.InferInput<T> : never;

// internal InnerSteps
interface InnerSteps extends RouteSteps {
    aroundHandler?: MiddlewareHandler;
    call?: (c: Context, input: RouteInput, instance: Handlers) => unknown;
    requestHeaders?: Readonly<Record<string, RequestHeader>>;
}

// internal Kind
interface Kind {
    readonly key: string;
    readonly where: string;
    readonly receive: ReadonlyMap<string, StandardSchemaV1>;
    readonly send: ReadonlyMap<string, StandardSchemaV1>;
}

// internal Opening
interface Opening {
    opened(wire: Wire): void;
    abandoned(): void;
}

// internal Out
type Out<T> = T extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<T> : never;

// internal RequestHeader
interface RequestHeader {
    readonly description: string;
    readonly required: boolean;
}

// internal RouteInput
declare class RouteInput {
     _params: unknown;
     _query: unknown;
     _headers: unknown;
     _cookies: unknown;
     _body: unknown;
    constructor(c: Context);
    get params(): unknown;
    get query(): unknown;
    get headers(): unknown;
    get cookies(): unknown;
    get body(): unknown;
    get signal(): AbortSignal;
}

// internal Settings
interface Settings {
    readonly origins: readonly string[] | ((origin: string, c: Context) => boolean) | undefined;
    readonly caller: ((c: Context) => CallerId | Promise<CallerId>) | undefined;
    readonly transport: EventTransport | undefined;
    readonly maxMessage: number;
    readonly rate: {
        readonly limit: number;
        readonly window: number;
    } | false;
    readonly maxPerCaller: number | undefined;
    readonly maxBuffered: number;
    readonly maxAge: number | false;
}

// internal SocketMethods
type SocketMethods<C> = {
    [M in keyof C]: [SocketSchemas<C[M]>] extends [never] ? never : M;
}[keyof C];

// internal SocketResult
type SocketResult<S extends RouteSchemas> = {} extends Handlers<S> ? Handlers<S> | void : Handlers<S>;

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

// internal Upgrade
type Upgrade = (c: Context, opening: Opening) => Response | undefined | Promise<Response | undefined>;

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

// external Context from 'hono'

// external MiddlewareHandler from 'hono'

// external StandardSchemaV1 from '@standard-schema/spec'

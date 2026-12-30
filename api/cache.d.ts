// The public types of `hinojs/cache`. Written by `pnpm api:update`: do not edit.

// export Cache
declare class Cache {
    constructor(store: CacheStore, logger: Logger);
    get<T = unknown>(key: string): Promise<Cached<T> | undefined>;
    set(key: string, value: unknown, options: EntryOptions): Promise<void>;
    delete(key: string): Promise<void>;
    deleteTags(...tags: string[]): Promise<void>;
    getOrSet<T>(key: string, load: () => T | PromiseLike<T>, options: EntryOptions): Promise<Cached<T>>;
    _connect(bus: EventBus): void;
}

// export CacheFill
type CacheFill = (value?: string) => void | PromiseLike<void>;

// export CacheOptions
interface CacheOptions {
    store?: CacheStore;
}

// export CacheStore
interface CacheStore {
    readonly shared?: boolean;
    get(key: string): string | undefined | PromiseLike<string | undefined>;
    set(key: string, value: string, ttl: number, tags: readonly string[]): void | PromiseLike<void>;
    delete(key: string): void | PromiseLike<void>;
    deleteTags(tags: readonly string[]): void | PromiseLike<void>;
    claim(key: string, ttl: number, tags: readonly string[]): CacheFill | PromiseLike<CacheFill>;
}

// export Cached
type Cached<T> = 0 extends 1 & T ? T : Jsonify<T>;

// export EntryOptions
interface EntryOptions {
    ttl: number;
    tags?: readonly string[];
}

// export RedisStoreClient
interface RedisStoreClient {
    eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown>;
}

// export cache
declare function cache(options?: CacheOptions): Plugin;

// export memoryStore
declare function memoryStore(options?: {
    max?: number;
}): CacheStore;

// export redisStore
declare function redisStore(redis: RedisStoreClient, options?: {
    prefix?: string;
    cluster?: boolean;
}): CacheStore;

// internal EventBus
declare class EventBus {
    on<T>(event: EventType<T>, listener: (payload: T, message?: EventMessage) => unknown): () => void;
    on<T>(event: EventType<T>, listener: (payload: T) => unknown): () => void;
    on(event: string, listener: Listener): () => void;
    emit<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>;
    emit(event: string, payload?: unknown): Promise<void>;
    _hears(name: string): boolean;
    _deliver(name: string, payload: unknown, message: EventMessage, headers?: Record<string, string>): Promise<void>;
    broadcast<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>;
    broadcast(event: string, payload?: unknown): Promise<void>;
    _publish(name: string, payload: unknown, message?: EventMessage): Promise<void>;
    _connect(): Promise<void>;
    _collect(app: App, { transport, maxHops }: EventsOptions): void;
    _drain(): Promise<void>;
}

// internal EventMessage
interface EventMessage {
    readonly id: string;
}

// internal EventTransport
interface EventTransport {
    publish(message: string): void | Promise<void>;
    subscribe(receive: (message: string) => void, onError?: (error: unknown) => void): (() => unknown) | Promise<() => unknown>;
}

// internal EventType
declare class EventType<T = unknown> {
    readonly name: string;
    readonly __payload?: T;
    constructor(name: string);
}

// internal EventsOptions
interface EventsOptions {
    transport?: EventTransport;
    maxHops?: number;
}

// internal IsTuple
type IsTuple<T extends ReadonlyArray<unknown>> = number extends T['length'] ? T extends readonly [unknown, ...unknown[]] | readonly [...unknown[], unknown] ? true : false : true;

// internal Jsonify
type Jsonify<T> = T extends string | number | boolean | bigint | symbol | null | undefined ? T : T extends Date ? string : T extends ReadonlyArray<infer U> ? IsTuple<T> extends true ? {
    -readonly [K in keyof T]: Jsonify<T[K]>;
} : Jsonify<U>[] : T extends object ? {
    [K in keyof T]: Jsonify<T[K]>;
} : T;

// internal Listener
type Listener = (payload: any, message?: EventMessage) => unknown;

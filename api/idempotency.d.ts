// The public types of `hinojs/idempotency`. Written by `pnpm api:update`: do not edit.

// export IdempotencyOptions
interface IdempotencyOptions {
    caller: (c: Context) => CallerId | Promise<CallerId>;
    store?: IdempotencyStore;
    keep?: number;
}

// export IdempotencyRecord
interface IdempotencyRecord {
    request: string;
    response?: string | undefined;
}

// export IdempotencyStore
interface IdempotencyStore {
    claim(key: string, owner: string, request: string, lifetime: number): IdempotencyRecord | undefined | PromiseLike<IdempotencyRecord | undefined>;
    keep(key: string, owner: string, record: Required<IdempotencyRecord>, lifetime: number): boolean | PromiseLike<boolean>;
    release(key: string, owner: string): void | PromiseLike<void>;
}

// export Idempotent
declare function Idempotent(options?: IdempotentOptions): MethodDecorator;

// export IdempotentOptions
interface IdempotentOptions {
    required?: boolean;
}

// export RedisStoreClient
type RedisStoreClient = RedisScripts;

// export idempotency
declare function idempotency(options: IdempotencyOptions): Plugin;

// export memoryStore
declare function memoryStore(options?: {
    maxSize?: number;
}): IdempotencyStore;

// export redisStore
declare function redisStore(redis: RedisStoreClient, options?: {
    prefix?: string;
}): IdempotencyStore;

// export releaseIdempotencyKey
declare function releaseIdempotencyKey(c: Context): void;

// internal CallerId
type CallerId = string | number | null | undefined;

// internal RedisScripts
interface RedisScripts {
    eval(script: string, keys: number, ...keysAndArguments: Array<string | number>): Promise<unknown>;
}

// external Context from 'hono'

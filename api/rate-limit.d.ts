// The public types of `hinojs/rate-limit`. Written by `pnpm api:update`: do not edit.

// export Limit
interface Limit {
    limit: number;
    window: number;
    key?: RateLimitKey;
    refusals?: RefusalLimit | false;
}

// export RateLimit
declare function RateLimit(limit: RouteLimit | false): ClassOrMethodDecorator;

// export RateLimitCount
interface RateLimitCount {
    count: number;
    resetIn: number;
}

// export RateLimitKey
type RateLimitKey = 'address' | ((c: Context) => KeyValue | Promise<KeyValue>);

// export RateLimitOptions
interface RateLimitOptions extends Limit {
    store?: RateLimitStore;
    onStoreError?: 'allow' | 'refuse';
    headers?: boolean;
    skip?: (c: Context) => boolean;
}

// export RateLimitStore
interface RateLimitStore {
    hit(key: string, window: number, limit: number): RateLimitCount | PromiseLike<RateLimitCount>;
}

// export RedisStoreClient
interface RedisStoreClient {
    eval(script: string, keys: number, key: string, window: number): Promise<unknown>;
}

// export RefusalLimit
interface RefusalLimit {
    limit?: number;
    window?: number;
    statuses?: readonly number[];
}

// export RouteLimit
interface RouteLimit extends Limit {
    name?: string;
}

// export memoryStore
declare function memoryStore(options?: {
    max?: number;
}): RateLimitStore;

// export rateLimit
declare function rateLimit(options: RateLimitOptions): Plugin;

// export redisStore
declare function redisStore(redis: RedisStoreClient, options?: {
    prefix?: string;
}): RateLimitStore;

// internal KeyValue
type KeyValue = string | number | null | undefined;

// external Context from 'hono'

// The public types of `hinojs/lock`. Written by `pnpm api:update`: do not edit.

// export HeldLock
interface HeldLock {
    readonly signal: AbortSignal;
    readonly fence: number;
}

// export LockAbortedError
declare class LockAbortedError extends Error {
    readonly lock: string;
    name: string;
    constructor(lock: string, options?: ErrorOptions);
}

// export LockHeldError
declare class LockHeldError extends Error {
    readonly lock: string;
    name: string;
    constructor(lock: string);
}

// export LockLostError
declare class LockLostError extends Error {
    readonly lock: string;
    name: string;
    constructor(lock: string, options?: ErrorOptions);
}

// export LockOptions
interface LockOptions {
    wait?: number;
    lifetime?: number;
    signal?: AbortSignal;
}

// export LockStore
interface LockStore {
    acquire(name: string, token: string, lifetime: number): number | undefined | PromiseLike<number | undefined>;
    extend(name: string, token: string, lifetime: number): boolean | PromiseLike<boolean>;
    release(name: string, token: string): boolean | PromiseLike<boolean>;
}

// export LockUnavailableError
declare class LockUnavailableError extends Error {
    readonly lock: string;
    name: string;
    constructor(lock: string, options?: ErrorOptions);
}

// export Locks
declare class Locks {
    constructor(store: LockStore, logger: Logger);
    run<T>(name: string, work: (lock: HeldLock) => T | Promise<T>, options?: LockOptions): Promise<T>;
}

// export LocksOptions
interface LocksOptions {
    store?: LockStore;
}

// export RedisStoreClient
type RedisStoreClient = RedisScripts;

// export locks
declare function locks(options?: LocksOptions): Plugin;

// export memoryStore
declare function memoryStore(): LockStore;

// export redisStore
declare function redisStore(redis: RedisStoreClient, options?: {
    prefix?: string;
    cluster?: boolean;
}): LockStore;

// internal RedisScripts
interface RedisScripts {
    eval(script: string, keys: number, ...keysAndArguments: Array<string | number>): Promise<unknown>;
}

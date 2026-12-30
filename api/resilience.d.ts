// The public types of `hinojs/resilience`. Written by `pnpm api:update`: do not edit.

// export Attempt
interface Attempt {
    readonly attempt: number;
    readonly signal: AbortSignal;
}

// export CircuitBreaker
interface CircuitBreaker {
    readonly name: string;
    readonly state: CircuitState;
    run<T>(call: () => T | PromiseLike<T>, options?: CircuitRunOptions): Promise<T>;
}

// export CircuitBreakerOptions
interface CircuitBreakerOptions {
    failures?: number;
    rest?: number;
    counts?: (error: unknown) => boolean;
}

// export CircuitOpenError
declare class CircuitOpenError extends Error {
    readonly circuit: string;
    readonly retryAfter: number;
    name: string;
    constructor(
    circuit: string,
    retryAfter: number);
}

// export CircuitRunOptions
interface CircuitRunOptions {
    signal?: AbortSignal;
}

// export CircuitState
type CircuitState = 'closed' | 'open' | 'half-open';

// export KeyedRetryOptions
interface KeyedRetryOptions extends RetryOptions {
    idempotencyKey: string;
}

// export RetryOptions
interface RetryOptions {
    attempts?: number;
    backoff?: number;
    maxBackoff?: number;
    total?: number;
    when?: (error: unknown) => boolean;
    signal?: AbortSignal;
    name?: string;
}

// export SafeRetryOptions
interface SafeRetryOptions extends RetryOptions {
    safe: true;
}

// export TimeoutError
declare class TimeoutError extends Error {
    readonly ms: number;
    name: string;
    constructor(
    ms: number, options?: ErrorOptions);
}

// export TimeoutOptions
interface TimeoutOptions {
    signal?: AbortSignal;
}

// export circuitBreaker
declare function circuitBreaker(name: string, options?: CircuitBreakerOptions): CircuitBreaker;

// export resilienceErrors
declare function resilienceErrors(): ErrorMapper;

// export retry
declare function retry<T>(call: (attempt: Attempt & {
    readonly idempotencyKey: string;
}) => T | PromiseLike<T>, options: KeyedRetryOptions): Promise<T>;
declare function retry<T>(call: (attempt: Attempt) => T | PromiseLike<T>, options: SafeRetryOptions): Promise<T>;

// export timeout
declare function timeout<T>(ms: number, call: (signal: AbortSignal) => T | PromiseLike<T>, options?: TimeoutOptions): Promise<T>;

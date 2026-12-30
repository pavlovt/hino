// The public types of `hinojs/queue`. Written by `pnpm api:update`: do not edit.

// export AdapterJob
interface AdapterJob {
    id: string;
    payload: unknown;
    attempt: number;
    attempts: number;
    headers?: Record<string, string> | undefined;
}

// export AddOptions
interface AddOptions extends QueueDefaults {
    delay?: number;
    id?: string;
}

// export Consume
declare function Consume<In, Out>(queue: QueueDefinition<In, Out>, options?: ConsumeOptions): <This, V extends (this: This, payload: Out, job: JobContext) => unknown>(_value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export ConsumeOptions
interface ConsumeOptions {
    concurrency?: number;
}

// export FailedJob
interface FailedJob extends AdapterJob {
    queue: string;
    error: unknown;
}

// export FailedJobEvent
interface FailedJobEvent {
    queue: string;
    id: string;
    payload: unknown;
    attempt: number;
    attempts: number;
    error: unknown;
}

// export JobContext
interface JobContext {
    readonly id: string;
    readonly queue: string;
    readonly attempt: number;
    readonly attempts: number;
}

// export JobFailed
declare const JobFailed: import(".").EventType<FailedJobEvent>;

// export MemoryQueueAdapter
declare class MemoryQueueAdapter implements QueueAdapter {
    readonly name = "memory";
    readonly failed: FailedJob[];
    readonly check: typeof checkJobId;
    add(queue: string, payload: unknown, options: StoreOptions): Promise<{
        id: string;
    }>;
    consume(queue: string, options: Required<ConsumeOptions>, handler: (job: AdapterJob) => Promise<void>): Promise<() => Promise<void>>;
    counts(queue: string): Promise<QueueCounts>;
    close(): Promise<void>;
    idle(): Promise<void>;
    _waiting(): number;
    size(queue: string): number;
}

// export QueueAdapter
interface QueueAdapter {
    readonly name?: string;
    add(queue: string, payload: unknown, options: StoreOptions): Promise<{
        id: string;
    }>;
    check?(queue: string, id: string | undefined): void;
    consume(queue: string, options: Required<ConsumeOptions> & {
        defaults?: QueueDefaults;
    }, handler: (job: AdapterJob) => Promise<void>): Promise<() => Promise<void>>;
    counts?(queue: string): Promise<QueueCounts>;
    receive?(batch: unknown): Promise<unknown>;
    close?(): Promise<void>;
    bind?(context: {
        logger: Logger;
    }): void;
}

// export QueueCounts
interface QueueCounts {
    waiting: number;
    delayed: number;
    active?: number;
    failed?: number;
}

// export QueueDefaults
interface QueueDefaults {
    attempts?: number;
    backoff?: number;
}

// export QueueDefinition
declare class QueueDefinition<In = unknown, Out = In> {
    readonly name: string;
    readonly schema: StandardSchemaV1 | undefined;
    readonly defaults: QueueDefaults;
    readonly __types?: [In, Out];
    constructor(name: string, schema: StandardSchemaV1 | undefined, defaults: QueueDefaults);
}

// export QueuePayloadError
declare class QueuePayloadError extends Error {
    readonly issues: ReadonlyArray<{
        path: string;
        message: string;
    }>;
    name: string;
    constructor(queue: string, issues: ReadonlyArray<{
        path: string;
        message: string;
    }>);
}

// export Queues
declare class Queues {
    constructor(adapter: QueueAdapter);
    add<In>(queue: QueueDefinition<In, any>, payload: In, options?: AddOptions): Promise<{
        id: string;
    }>;
    _produce<In>(queue: QueueDefinition<In, any>, payload: In, options: AddOptions, store: (job: StoreOptions) => Promise<{
        id: string;
    }>): Promise<{
        id: string;
    }>;
    _check(queue: string, id: string | undefined): void;
    _store(queue: string, payload: unknown, job: StoreOptions): Promise<{
        id: string;
    }>;
    _collect(app: App): void;
    _start(): Promise<void>;
    _startOnDemand(platform: Platform | undefined): Promise<void>;
    _stop(lost?: Logger): Promise<void>;
}

// export QueuesOptions
interface QueuesOptions {
    adapter?: QueueAdapter;
}

// export StoreOptions
type StoreOptions = Required<QueueDefaults> & Pick<AddOptions, 'delay' | 'id'> & {
    headers?: Record<string, string> | undefined;
};

// export UnrecoverableJobError
declare class UnrecoverableJobError extends Error {
    name: string;
}

// export createQueue
declare function createQueue<S extends StandardSchemaV1>(name: string, schema: S, defaults?: QueueDefaults): QueueDefinition<StandardSchemaV1.InferInput<S>, StandardSchemaV1.InferOutput<S>>;
declare function createQueue<T>(name: string, schema?: undefined, defaults?: QueueDefaults): QueueDefinition<T, T>;

// export memoryQueue
declare function memoryQueue(): MemoryQueueAdapter;

// export queues
declare function queues(options?: QueuesOptions): Plugin;

// internal EventType
declare class EventType<T = unknown> {
    readonly name: string;
    readonly __payload?: T;
    constructor(name: string);
}

// internal Platform
interface Platform {
    checkCron(job: string, expression: string, timezone: string | undefined): void;
    normalCron(expression: string): string;
    scheduled?: (expression: string, scheduledFor: Date) => Promise<void>;
    queue?: (batch: unknown) => Promise<unknown>;
    readonly sockets?: 'here' | SocketsElsewhere;
}

// internal SocketsElsewhere
interface SocketsElsewhere {
    send(route: string, room: string | null, except: readonly string[], frame: string): Promise<void>;
    disconnect(caller: string): Promise<void>;
}

// internal checkJobId
declare function checkJobId(queue: string, id: string | undefined): void;

// external StandardSchemaV1 from '@standard-schema/spec'

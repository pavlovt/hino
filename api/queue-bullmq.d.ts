// The public types of `hinojs/queue/bullmq`. Written by `pnpm api:update`: do not edit.

// export BullmqOptions
interface BullmqOptions {
    connection: ConnectionOptions;
    prefix?: string;
    keepFailed?: number;
    readyTimeout?: number;
    queue?: Partial<QueueOptions>;
    worker?: Partial<WorkerOptions>;
}

// export bullmq
declare function bullmq(options: BullmqOptions): QueueAdapter;

// internal AdapterJob
interface AdapterJob {
    id: string;
    payload: unknown;
    attempt: number;
    attempts: number;
    headers?: Record<string, string> | undefined;
}

// internal AddOptions
interface AddOptions extends QueueDefaults {
    delay?: number;
    id?: string;
}

// internal ConsumeOptions
interface ConsumeOptions {
    concurrency?: number;
}

// internal QueueAdapter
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

// internal QueueCounts
interface QueueCounts {
    waiting: number;
    delayed: number;
    active?: number;
    failed?: number;
}

// internal QueueDefaults
interface QueueDefaults {
    attempts?: number;
    backoff?: number;
}

// internal StoreOptions
type StoreOptions = Required<QueueDefaults> & Pick<AddOptions, 'delay' | 'id'> & {
    headers?: Record<string, string> | undefined;
};

// external ConnectionOptions from 'bullmq'

// external QueueOptions from 'bullmq'

// external WorkerOptions from 'bullmq'

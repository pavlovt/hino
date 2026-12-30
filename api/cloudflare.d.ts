// The public types of `hinojs/cloudflare`. Written by `pnpm api:update`: do not edit.

// export Bindings
declare const Bindings: Token<Cloudflare.Env>;

// export CloudflareQueuesOptions
interface CloudflareQueuesOptions {
    ids: LockStore | false;
    idTtl?: number;
    maxRetries?: number;
    failed?: QueueBinding;
}

// export CreateWorkerOptions
interface CreateWorkerOptions extends Omit<AppOptions, 'serve'> {
    socketObjects?: SocketObjectNamespace;
}

// export CronEvent
interface CronEvent {
    readonly cron: string;
    readonly scheduledTime: number;
    noRetry(): void;
}

// export DurableStoreNamespace
interface DurableStoreNamespace {
    getByName(name: string): object;
}

// export DurableStores
interface DurableStores {
    readonly locks: LockStore;
    readonly schedule: LockAdapter;
    readonly rateLimit: RateLimitStore;
    readonly idempotency: IdempotencyStore;
    readonly cache: CacheStore;
}

// export QueueBatch
interface QueueBatch {
    readonly queue: string;
    readonly messages: readonly QueueMessage[];
    retryAll(options?: {
        delaySeconds?: number;
    }): void;
}

// export QueueBinding
interface QueueBinding {
    send(body: unknown, options?: {
        contentType?: 'json';
        delaySeconds?: number;
    }): Promise<unknown>;
}

// export QueueMessage
interface QueueMessage {
    readonly id: string;
    readonly body: unknown;
    readonly attempts: number;
    ack(): void;
    retry(options?: {
        delaySeconds?: number;
    }): void;
}

// export R2BucketBinding
interface R2BucketBinding {
    put(key: string, value: Uint8Array, options: R2Metadata): PromiseLike<unknown>;
    get(key: string): PromiseLike<{
        readonly body: unknown;
        readonly size: number;
        readonly httpMetadata?: {
            readonly contentType?: string;
        };
    } | null>;
    delete(key: string): PromiseLike<void>;
    createMultipartUpload(key: string, options: R2Metadata): PromiseLike<{
        uploadPart(number: number, value: Uint8Array): PromiseLike<{
            partNumber: number;
            etag: string;
        }>;
        complete(parts: Array<{
            partNumber: number;
            etag: string;
        }>): PromiseLike<unknown>;
        abort(): PromiseLike<void>;
    }>;
}

// export SocketObjectNamespace
interface SocketObjectNamespace {
    getByName(name: string): object;
}

// export WorkerContext
interface WorkerContext {
    waitUntil(promise: Promise<unknown>): void;
}

// export WorkerExports
interface WorkerExports {
    fetch(request: Request, env: Cloudflare.Env, ctx: WorkerContext): Promise<Response>;
    scheduled(event: CronEvent, env: Cloudflare.Env, ctx: WorkerContext): Promise<void>;
    queue(batch: QueueBatch, env: Cloudflare.Env, ctx: WorkerContext): Promise<void>;
}

// export cloudflareQueues
declare function cloudflareQueues(bindings: Record<string, QueueBinding>, options: CloudflareQueuesOptions): QueueAdapter;

// export createWorker
declare function createWorker(options: CreateWorkerOptions | ((env: Cloudflare.Env) => CreateWorkerOptions | Promise<CreateWorkerOptions>)): WorkerExports;

// export cronTriggers
declare function cronTriggers(app: App): string[];

// export durableStores
declare function durableStores(namespace: DurableStoreNamespace, options?: {
    prefix?: string;
}): DurableStores;

// export r2Storage
declare function r2Storage(bucket: R2BucketBinding): StorageAdapter;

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

// internal CacheFill
type CacheFill = (value?: string) => void | PromiseLike<void>;

// internal CacheStore
interface CacheStore {
    readonly shared?: boolean;
    get(key: string): string | undefined | PromiseLike<string | undefined>;
    set(key: string, value: string, ttl: number, tags: readonly string[]): void | PromiseLike<void>;
    delete(key: string): void | PromiseLike<void>;
    deleteTags(tags: readonly string[]): void | PromiseLike<void>;
    claim(key: string, ttl: number, tags: readonly string[]): CacheFill | PromiseLike<CacheFill>;
}

// internal ConsumeOptions
interface ConsumeOptions {
    concurrency?: number;
}

// internal IdempotencyRecord
interface IdempotencyRecord {
    request: string;
    response?: string | undefined;
}

// internal IdempotencyStore
interface IdempotencyStore {
    claim(key: string, owner: string, request: string, lifetime: number): IdempotencyRecord | undefined | PromiseLike<IdempotencyRecord | undefined>;
    keep(key: string, owner: string, record: Required<IdempotencyRecord>, lifetime: number): boolean | PromiseLike<boolean>;
    release(key: string, owner: string): void | PromiseLike<void>;
}

// internal LockAdapter
interface LockAdapter {
    acquire(name: string, ttl: number): boolean | Promise<boolean>;
}

// internal LockStore
interface LockStore {
    acquire(name: string, token: string, lifetime: number): number | undefined | PromiseLike<number | undefined>;
    extend(name: string, token: string, lifetime: number): boolean | PromiseLike<boolean>;
    release(name: string, token: string): boolean | PromiseLike<boolean>;
}

// internal PutOptions
interface PutOptions {
    contentType: string;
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

// internal R2Metadata
interface R2Metadata {
    httpMetadata: {
        contentType: string;
    };
}

// internal RateLimitCount
interface RateLimitCount {
    count: number;
    resetIn: number;
}

// internal RateLimitStore
interface RateLimitStore {
    hit(key: string, window: number, limit: number): RateLimitCount | PromiseLike<RateLimitCount>;
}

// internal SignDownloadOptions
interface SignDownloadOptions {
    expiresIn: number;
    filename?: string;
}

// internal SignUploadOptions
interface SignUploadOptions {
    expiresIn: number;
    contentType: string;
    size: number;
}

// internal SignedUpload
interface SignedUpload {
    readonly url: string;
    readonly method: 'PUT';
    readonly headers: Readonly<Record<string, string>>;
}

// internal StorageAdapter
interface StorageAdapter {
    put(key: string, body: ReadableStream<Uint8Array> | Uint8Array, options: PutOptions): Promise<void>;
    get(key: string): Promise<StoredFile | undefined>;
    delete(key: string): Promise<void>;
    signDownload?(key: string, options: SignDownloadOptions): Promise<string>;
    signUpload?(key: string, options: SignUploadOptions): Promise<SignedUpload>;
}

// internal StoreOptions
type StoreOptions = Required<QueueDefaults> & Pick<AddOptions, 'delay' | 'id'> & {
    headers?: Record<string, string> | undefined;
};

// internal StoredFile
interface StoredFile {
    readonly stream: ReadableStream<Uint8Array>;
    readonly size: number;
    readonly contentType: string;
}

// augmentation global
declare global {
    namespace Cloudflare {
        interface Env {
        }
    }
}

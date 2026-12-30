// The public types of `hinojs/cloudflare/objects`. Written by `pnpm api:update`: do not edit.

// export EntryClaim
interface EntryClaim {
    version: string | undefined;
    at: number;
}

// export HinoStore
declare class HinoStore extends DurableObject {
    constructor(ctx: object, env: unknown);
    lockAcquire(token: string, lifetime: number): number | undefined;
    lockExtend(token: string, lifetime: number): boolean;
    lockRelease(token: string, again: boolean): boolean;
    hit(window: number, limit: number): RateLimitCount;
    keyClaim(owner: string, request: string, lifetime: number): IdempotencyRecord | undefined;
    keyKeep(owner: string, { request, response }: Required<IdempotencyRecord>, lifetime: number): boolean;
    keyRelease(owner: string): void;
    entryRead(): {
        value: string;
        tags: readonly TagStamp[];
    } | undefined;
    entryClaim(): EntryClaim;
    entryWrite(value: string, ttl: number, tags: readonly TagStamp[], claim?: EntryClaim): void;
    entryDelete(): void;
    tagRead(): string | undefined;
    tagDrop(): void;
    alarm(): Promise<void>;
}

// export SocketObjectClass
type SocketObjectClass = new (ctx: ConstructorParameters<typeof DurableObject>[0], env: Cloudflare.Env) => DurableObject<Cloudflare.Env> & SocketObject;

// export SocketObjectOptions
interface SocketObjectOptions {
    maxSockets?: number;
}

// export TagStamp
type TagStamp = readonly [tag: string, version: string | undefined];

// export socketObject
declare function socketObject(worker: WorkerExports, options?: SocketObjectOptions): SocketObjectClass;

// internal CronEvent
interface CronEvent {
    readonly cron: string;
    readonly scheduledTime: number;
    noRetry(): void;
}

// internal IdempotencyRecord
interface IdempotencyRecord {
    request: string;
    response?: string | undefined;
}

// internal QueueBatch
interface QueueBatch {
    readonly queue: string;
    readonly messages: readonly QueueMessage[];
    retryAll(options?: {
        delaySeconds?: number;
    }): void;
}

// internal QueueMessage
interface QueueMessage {
    readonly id: string;
    readonly body: unknown;
    readonly attempts: number;
    ack(): void;
    retry(options?: {
        delaySeconds?: number;
    }): void;
}

// internal RateLimitCount
interface RateLimitCount {
    count: number;
    resetIn: number;
}

// internal SocketObject
interface SocketObject {
    fetch(request: Request): Promise<Response>;
    roomSend(route: string, room: string | null, except: readonly string[], frame: string): void | PromiseLike<void>;
    callerDisconnect(caller: string): void | PromiseLike<void>;
}

// internal WorkerContext
interface WorkerContext {
    waitUntil(promise: Promise<unknown>): void;
}

// internal WorkerExports
interface WorkerExports {
    fetch(request: Request, env: Cloudflare.Env, ctx: WorkerContext): Promise<Response>;
    scheduled(event: CronEvent, env: Cloudflare.Env, ctx: WorkerContext): Promise<void>;
    queue(batch: QueueBatch, env: Cloudflare.Env, ctx: WorkerContext): Promise<void>;
}

// augmentation global
declare global {
    namespace Cloudflare {
        interface Env {
        }
    }
}

// external DurableObject from 'cloudflare:workers'

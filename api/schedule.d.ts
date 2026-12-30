// The public types of `hinojs/schedule`. Written by `pnpm api:update`: do not edit.

// export Cron
declare function Cron(expression: string, options?: CronOptions): MethodDecorator;

// export CronOptions
interface CronOptions extends JobOptions {
    timezone?: string;
    lock?: boolean | 'exclusive';
}

// export Interval
declare function Interval(ms: number, options?: IntervalOptions): MethodDecorator;

// export IntervalOptions
interface IntervalOptions extends JobOptions {
    lock?: 'exclusive';
}

// export JobInfo
interface JobInfo {
    readonly name: string;
    readonly kind: 'cron' | 'interval' | 'timeout';
    readonly schedule: string | number;
    readonly runs: number;
    readonly skipped: number;
    readonly elsewhere: number;
    readonly running: boolean;
    readonly lastError: unknown;
}

// export JobOptions
interface JobOptions {
    name?: string;
    overlap?: boolean;
}

// export LockAdapter
interface LockAdapter {
    acquire(name: string, ttl: number): boolean | Promise<boolean>;
}

// export RedisLockClient
interface RedisLockClient {
    set(key: string, value: string, px: 'PX', milliseconds: number, nx: 'NX'): Promise<unknown>;
}

// export ScheduleAdapter
interface ScheduleAdapter {
    cron(expression: string, options: {
        timezone?: string;
    }, tick: (scheduledFor?: Date) => void): () => void;
    interval(ms: number, tick: () => void): () => void;
    timeout(ms: number, tick: () => void): () => void;
}

// export ScheduleOptions
interface ScheduleOptions {
    adapter?: ScheduleAdapter;
    lock?: LockAdapter;
    lockTtl?: number;
    lockWait?: number;
}

// export Scheduler
declare class Scheduler {
    jobs(): JobInfo[];
    run(name: string): Promise<void>;
    _crons(): Array<{
        name: string;
        expression: string;
        timezone: string | undefined;
    }>;
    _lockTimes({ lockTtl, lockWait }: ScheduleOptions): void;
    _checkCrons(): Promise<void>;
    _startOnDemand(platform: Platform | undefined, lock: LockAdapter | undefined): void;
    _collect(app: App): void;
    _start(adapter: ScheduleAdapter, lock: LockAdapter | undefined): void;
    _stop(): Promise<void>;
}

// export Timeout
declare function Timeout(ms: number, options?: JobOptions): MethodDecorator;

// export memoryLock
declare function memoryLock(): LockAdapter;

// export nodeScheduleAdapter
declare function nodeScheduleAdapter(): Promise<ScheduleAdapter>;

// export redisLock
declare function redisLock(redis: RedisLockClient, options?: {
    prefix?: string;
}): LockAdapter;

// export schedule
declare function schedule(options?: ScheduleOptions): Plugin;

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

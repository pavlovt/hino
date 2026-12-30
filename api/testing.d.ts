// The public types of `hinojs/testing`. Written by `pnpm api:update`: do not edit.

// export SocketRefused
declare class SocketRefused extends Error {
    readonly response: Response;
    name: string;
    readonly status: number;
    constructor(
    response: Response);
}

// export StartedService
interface StartedService<T> {
    readonly service: T;
    close(): Promise<void>;
}

// export TestAppOptions
interface TestAppOptions extends AppOptions {
    overrides?: Provider[];
}

// export TestServiceOptions
interface TestServiceOptions {
    overrides?: Provider[];
}

// export TestSocket
interface TestSocket {
    send(event: string, data?: unknown): void;
    sendRaw(frame: string | Uint8Array): void;
    next(event?: string): Promise<Message>;
    readonly messages: readonly Message[];
    readonly closed: Promise<{
        code: number;
        reason: string;
    }>;
    close(code?: number, reason?: string): void;
}

// export connect
declare function connect(app: App, path: string, init?: {
    headers?: Record<string, string>;
}): Promise<TestSocket>;

// export createService
declare function createService<T>(service: InjectionToken<T>, options?: TestServiceOptions): T;

// export createTestApp
declare function createTestApp(options?: TestAppOptions): Promise<App>;

// export startService
declare function startService<T>(service: InjectionToken<T>, options?: TestServiceOptions): Promise<StartedService<T>>;

// internal Message
interface Message {
    event: string;
    data: unknown;
}

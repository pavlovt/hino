// The public types of `hinojs/events`. Written by `pnpm api:update`: do not edit.

// export EventBus
declare class EventBus {
    on<T>(event: EventType<T>, listener: (payload: T, message?: EventMessage) => unknown): () => void;
    on<T>(event: EventType<T>, listener: (payload: T) => unknown): () => void;
    on(event: string, listener: Listener): () => void;
    emit<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>;
    emit(event: string, payload?: unknown): Promise<void>;
    _hears(name: string): boolean;
    _deliver(name: string, payload: unknown, message: EventMessage, headers?: Record<string, string>): Promise<void>;
    broadcast<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>;
    broadcast(event: string, payload?: unknown): Promise<void>;
    _publish(name: string, payload: unknown, message?: EventMessage): Promise<void>;
    _connect(): Promise<void>;
    _collect(app: App, { transport, maxHops }: EventsOptions): void;
    _drain(): Promise<void>;
}

// export EventMessage
interface EventMessage {
    readonly id: string;
}

// export EventTransport
interface EventTransport {
    publish(message: string): void | Promise<void>;
    subscribe(receive: (message: string) => void, onError?: (error: unknown) => void): (() => unknown) | Promise<() => unknown>;
}

// export EventType
declare class EventType<T = unknown> {
    readonly name: string;
    readonly __payload?: T;
    constructor(name: string);
}

// export EventsOptions
interface EventsOptions {
    transport?: EventTransport;
    maxHops?: number;
}

// export OnEvent
declare function OnEvent<T>(event: EventType<T>): <This, V extends (this: This, payload: T) => unknown>(value: V, context: ClassMethodDecoratorContext<This, V>) => void;
declare function OnEvent(event: string): <This, V extends (this: This, payload: any) => unknown>(value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export RedisPubSubClient
interface RedisPubSubClient {
    publish(channel: string, message: string): Promise<unknown>;
    duplicate(): {
        subscribe(channel: string): Promise<unknown>;
        on(event: 'message', listener: (channel: string, message: string) => void): unknown;
        on(event: 'error', listener: (error: unknown) => void): unknown;
        quit(): Promise<unknown>;
        disconnect?(): void;
    };
}

// export createEvent
declare function createEvent<T = void>(name: string): EventType<T>;

// export events
declare function events(options?: EventsOptions): Plugin;

// export memoryTransport
declare function memoryTransport(): EventTransport;

// export redisTransport
declare function redisTransport(redis: RedisPubSubClient, options?: {
    channel?: string;
    readyTimeout?: number;
}): EventTransport;

// internal Listener
type Listener = (payload: any, message?: EventMessage) => unknown;

// The public types of `hinojs/node`. Written by `pnpm api:update`: do not edit.

// export ClosableServer
interface ClosableServer {
    close(callback?: (error?: Error) => void): unknown;
    closeIdleConnections?(): void;
    closeAllConnections?(): void;
}

// export ListenOptions
interface ListenOptions extends ShutdownOptions {
    port?: number;
    hostname?: string;
    requestTimeout?: number;
    keepAliveTimeout?: number;
}

// export Listening
interface Listening extends Shutdown {
    readonly server: ServerType;
    readonly port: number;
    readonly hostname: string;
}

// export ServeAppOptions
interface ServeAppOptions {
    root: string | URL;
    assets?: string | RegExp;
    api?: string | string[];
}

// export Shutdown
interface Shutdown {
    close(signal?: string): Promise<void>;
}

// export ShutdownOptions
interface ShutdownOptions {
    signals?: NodeJS.Signals[] | false;
    shutdownTimeout?: number;
    shutdownDelay?: number;
    closeTimeout?: number;
}

// export WebSocketOption
type WebSocketOption = ServerOptions extends {
    websocket?: infer W;
} ? NonNullable<W> : never;

// export gracefulShutdown
declare function gracefulShutdown(app: App, server: ClosableServer, options?: ShutdownOptions): Shutdown;

// export listen
declare function listen(app: App, options?: ListenOptions): Promise<Listening>;

// export serveApp
declare function serveApp(app: App, options: ServeAppOptions): void;

// export websocket
declare function websocket(app: App): Promise<WebSocketOption | undefined>;

// internal ServerOptions
type ServerOptions = Parameters<typeof adapter.createAdaptorServer>[0];

// external * from '@hono/node-server'

// external ServerType from '@hono/node-server'

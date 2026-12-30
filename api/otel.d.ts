// The public types of `hinojs/otel`. Written by `pnpm api:update`: do not edit.

// export OtelOptions
interface OtelOptions {
    clientAddress?: boolean;
    trustCaller?: boolean | ((c: Context) => boolean);
}

// export otel
declare function otel(options?: OtelOptions): Plugin;

// external Context from 'hono'

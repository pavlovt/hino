// The public types of `hinojs/braceml`. Written by `pnpm api:update`: do not edit.

// export BracemlOptions
interface BracemlOptions {
    views: string;
    components?: string | string[];
    globals?: Globals | ((c: Context) => Globals | Promise<Globals>);
    errorViews?: {
        [status: number]: string;
        default?: string;
    };
    cache?: boolean;
    strict?: boolean;
}

// export braceml
declare function braceml(options: BracemlOptions): Plugin;

// internal Globals
type Globals = Record<string, unknown>;

// external Context from 'hono'

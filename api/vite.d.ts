// The public types of `hinojs/vite`. Written by `pnpm api:update`: do not edit.

// export DecoratorsPlugin
interface DecoratorsPlugin {
    name: string;
    enforce: 'pre';
    transform(code: string, id: string): Promise<TransformResult | undefined>;
}

// export DecoratorsPluginOptions
interface DecoratorsPluginOptions {
    include?: RegExp;
    target?: string;
}

// export decorators
declare function decorators(options?: DecoratorsPluginOptions): DecoratorsPlugin;

// internal TransformResult
interface TransformResult {
    code: string;
    map: string;
}

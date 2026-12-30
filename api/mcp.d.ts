// The public types of `hinojs/mcp`. Written by `pnpm api:update`: do not edit.

// export McpOptions
interface McpOptions extends ToolsOptions {
    path?: string;
    name: string;
    version: string;
    instructions?: string;
    forward?: string[];
    allowedOrigins?: readonly string[] | ((origin: string, c: Context) => boolean);
    allowedHosts?: readonly string[];
    guards?: GuardLike[];
    public?: boolean;
    middleware?: MiddlewareHandler[];
    bodyLimit?: number | false;
}

// export Prompt
declare function Prompt(options: PromptOptions): MethodDecorator;

// export PromptMessage
interface PromptMessage {
    role: 'user' | 'assistant';
    text: string;
}

// export PromptOptions
interface PromptOptions {
    name?: string;
    description: string;
    title?: string;
}

// export Resource
declare function Resource(options: ResourceOptions): MethodDecorator;

// export ResourceOptions
interface ResourceOptions {
    uri: string;
    description: string;
    name?: string;
    title?: string;
    mimeType?: string;
}

// export Tool
declare function Tool(options: ToolOptions): MethodDecorator;

// export ToolAnnotations
interface ToolAnnotations {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
}

// export ToolCallOptions
interface ToolCallOptions {
    headers?: Record<string, string>;
    signal?: AbortSignal;
    env?: unknown;
    from?: Context;
}

// export ToolInfo
interface ToolInfo {
    name: string;
    title?: string;
    description: string;
    inputSchema: JsonSchema;
    outputSchema?: JsonSchema;
    annotations: ToolAnnotations;
    route: RouteInfo;
    execute(input?: Record<string, unknown>, options?: ToolCallOptions): Promise<ToolResult>;
}

// export ToolOptions
interface ToolOptions {
    name?: string;
    description: string;
    title?: string;
    annotations?: ToolAnnotations;
}

// export ToolResult
interface ToolResult {
    status: number;
    isError: boolean;
    data: unknown;
}

// export ToolsOptions
interface ToolsOptions {
    toJsonSchema?: (schema: StandardSchemaV1, direction: 'input' | 'output') => JsonSchema | undefined;
    apiVersion?: string;
}

// export mcp
declare function mcp(options: McpOptions): Plugin;

// export tools
declare function tools(app: App, options?: ToolsOptions): ToolInfo[];

// internal JsonSchema
type JsonSchema = Record<string, unknown>;

// external Context from 'hono'

// external MiddlewareHandler from 'hono'

// external StandardSchemaV1 from '@standard-schema/spec'

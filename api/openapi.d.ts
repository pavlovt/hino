// The public types of `hinojs/openapi`. Written by `pnpm api:update`: do not edit.

// export ApiBody
declare function ApiBody(options: ApiBodyOptions): MethodDecorator;

// export ApiBodyOptions
interface ApiBodyOptions {
    description?: string;
    schema: StandardSchemaV1 | JsonSchema;
    contentType?: string;
    required?: boolean;
}

// export ApiExcludeController
declare function ApiExcludeController(): <T extends abstract new (...args: any[]) => unknown>(_value: T, context: ClassDecoratorContext<T>) => void;

// export ApiExcludeEndpoint
declare function ApiExcludeEndpoint(): MethodDecorator;

// export ApiOperation
declare function ApiOperation(options: ApiOperationOptions): MethodDecorator;

// export ApiOperationOptions
interface ApiOperationOptions {
    summary?: string;
    description?: string;
    operationId?: string;
    deprecated?: boolean;
}

// export ApiResponse
declare function ApiResponse(options: ApiResponseOptions): ClassOrMethodDecorator;

// export ApiResponseOptions
interface ApiResponseOptions {
    status: number | 'default';
    description?: string;
    schema?: StandardSchemaV1 | JsonSchema;
    contentType?: string;
}

// export ApiSecurity
declare function ApiSecurity(scheme: string, scopes?: string[]): ClassOrMethodDecorator;

// export ApiTags
declare function ApiTags(...tags: string[]): ClassOrMethodDecorator;

// export OpenApiDocument
interface OpenApiDocument {
    openapi: '3.1.0';
    info: OpenApiOptions['info'];
    servers?: OpenApiOptions['servers'];
    tags?: Array<{
        name: string;
        description?: string;
    }>;
    paths: Record<string, Record<string, Record<string, unknown>>>;
    components: {
        schemas: Record<string, JsonSchema>;
        securitySchemes?: Record<string, JsonSchema>;
    };
}

// export OpenApiOptions
interface OpenApiOptions {
    info: {
        title: string;
        version: string;
        description?: string;
        [key: string]: unknown;
    };
    servers?: Array<{
        url: string;
        description?: string;
    }>;
    tags?: Array<{
        name: string;
        description?: string;
    }>;
    securitySchemes?: Record<string, JsonSchema>;
    security?: SecurityRequirement[];
    toJsonSchema?: (schema: StandardSchemaV1, direction: 'input' | 'output') => JsonSchema | undefined;
    onUnconverted?: (where: string, reason?: string) => void;
    apiVersion?: string;
}

// export OpenApiPluginOptions
interface OpenApiPluginOptions extends OpenApiOptions {
    path?: string;
    guards?: GuardLike[];
    public?: boolean;
    ui?: string | false;
    uiAssets?: string;
    middleware?: MiddlewareHandler[];
}

// export createOpenApiDocument
declare function createOpenApiDocument(source: App | readonly RouteInfo[], options: OpenApiOptions): OpenApiDocument;

// export openapi
declare function openapi(options: OpenApiPluginOptions): Plugin;

// internal JsonSchema
type JsonSchema = Record<string, unknown>;

// internal SecurityRequirement
type SecurityRequirement = Record<string, string[]>;

// external MiddlewareHandler from 'hono'

// external StandardSchemaV1 from '@standard-schema/spec'

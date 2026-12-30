// The public types of `hinojs/graphql`. Written by `pnpm api:update`: do not edit.

// export CostOptions
interface CostOptions {
    max: number;
    fields?: Readonly<Record<string, FieldCost>>;
    listSize?: number;
}

// export FieldCost
interface FieldCost {
    weight?: number;
    size?: number | string | readonly string[];
    most?: number;
    list?: string | readonly string[];
}

// export GraphqlCode
type GraphqlCode = 'BAD_REQUEST' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'UNPROCESSABLE' | 'TOO_MANY_REQUESTS' | 'INTERNAL' | 'TOO_DEEP' | 'TOO_MANY_FIELDS' | 'TOO_LARGE' | 'INTROSPECTION' | 'COST' | 'ARGUMENT_TOO_LARGE' | 'UNAVAILABLE';

// export GraphqlCost
interface GraphqlCost {
    readonly cost: number | undefined;
    readonly depth: number;
    readonly rootFields: number;
    readonly refusals: readonly GraphqlRefusal[];
}

// export GraphqlCostOptions
interface GraphqlCostOptions extends Pick<GraphqlOptions, 'maxDepth' | 'maxRootFields' | 'maxFields' | 'maxTokens' | 'cost' | 'scalars'> {
    variables?: Readonly<Record<string, unknown>>;
    operationName?: string;
}

// export GraphqlFieldInfo
interface GraphqlFieldInfo {
    readonly endpoint: string;
    readonly type: string;
    readonly name: string;
    readonly resolver: Class | undefined;
    readonly handlerName: string | undefined;
    readonly guards: readonly GuardLike[];
    readonly public: boolean;
    readonly nullable: boolean;
}

// export GraphqlOptions
interface GraphqlOptions {
    path?: string;
    schema: GraphQLSchema;
    scalars?: Readonly<Record<string, GraphqlScalar>>;
    resolvers?: Class[];
    guards?: GuardLike[];
    public?: boolean;
    fieldGuards?: GuardLike[];
    bodyLimit?: number | false;
    maxDepth?: number | false;
    maxRootFields?: number | false;
    maxFields?: number | false;
    maxTokens?: number | false;
    cost?: CostOptions;
    subscriptions?: boolean | SubscriptionOptions;
    introspection?: boolean;
    validationRules?: ValidationRule[];
    cache?: number | false;
    ui?: string | false;
    uiAssets?: string;
    uiInProduction?: boolean;
}

// export GraphqlRefusal
interface GraphqlRefusal {
    readonly limit: 'maxTokens' | 'maxDepth' | 'maxRootFields' | 'maxFields' | 'introspection' | 'cost';
    readonly code: string;
    readonly message: string;
}

// export GraphqlScalar
interface GraphqlScalar {
    serialize?: (value: unknown) => unknown;
    parseValue?: (value: unknown) => unknown;
    parseLiteral?: (node: ValueNode, variables?: {
        [name: string]: unknown;
    } | null) => unknown;
}

// export GraphqlTypesOptions
interface GraphqlTypesOptions {
    scalars?: Record<string, string>;
}

// export Mutation
declare function Mutation(name?: string): RootFieldDecorator;

// export Query
declare function Query(name?: string): RootFieldDecorator;

// export ResolveField
declare function ResolveField(name?: string): TypeFieldDecorator;

// export Resolver
declare function Resolver(type?: string): <T extends AbstractClass>(_value: T, context: ClassDecoratorContext<T>) => void;

// export RootFieldDecorator
type RootFieldDecorator = <This, V extends (this: This, args: any, c: Context<any, any, any>, info: GraphQLResolveInfo) => unknown>(value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export Subscription
declare function Subscription(name?: string): RootFieldDecorator;

// export SubscriptionOptions
interface SubscriptionOptions {
    max?: number;
    caller?: (c: Context) => CallerId | Promise<CallerId>;
    maxPerCaller?: number;
    maxAge?: number | false;
    heartbeat?: number;
    transport?: EventTransport;
}

// export Subscriptions
declare class Subscriptions {
    disconnect(caller: string | number): Promise<void>;
}

// export TypeFieldDecorator
type TypeFieldDecorator = <This, V extends (this: This, parent: any, args: any, c: Context<any, any, any>, info: GraphQLResolveInfo) => unknown>(value: V, context: ClassMethodDecoratorContext<This, V>) => void;

// export createGraphqlTypes
declare function createGraphqlTypes(schema: GraphQLSchema, options?: GraphqlTypesOptions): string;

// export depthLimit
declare function depthLimit(most: number): ValidationRule;

// export feed
declare function feed<T>(c: Context, listen: (push: (event: T) => void) => () => unknown, options?: {
    buffer?: number;
}): AsyncIterableIterator<T>;

// export graphql
declare function graphql(options: GraphqlOptions): Plugin;

// export graphqlCost
declare function graphqlCost(schema: GraphQLSchema, query: string | DocumentNode, options?: GraphqlCostOptions): GraphqlCost;

// export graphqlFields
declare const graphqlFields: (app: App) => readonly GraphqlFieldInfo[];

// export signalOf
declare function signalOf(c: Context): AbortSignal;

// internal CallerId
type CallerId = string | number | null | undefined;

// internal EventTransport
interface EventTransport {
    publish(message: string): void | Promise<void>;
    subscribe(receive: (message: string) => void, onError?: (error: unknown) => void): (() => unknown) | Promise<() => unknown>;
}

// external Context from 'hono'

// external DocumentNode from 'graphql'

// external GraphQLResolveInfo from 'graphql'

// external GraphQLSchema from 'graphql'

// external ValidationRule from 'graphql'

// external ValueNode from 'graphql'

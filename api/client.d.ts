// The public types of `hinojs/client`. Written by `pnpm api:update`: do not edit.

// export ArgumentsOf
type ArgumentsOf<T extends {
    $?: object;
}, F extends keyof NonNullable<T['$']>> = NonNullable<T['$']>[F];

// export CallOptions
interface CallOptions {
    signal?: AbortSignal;
    headers?: Record<string, string>;
    onEventId?: (id: string) => void;
}

// export Client
type Client<Api extends Record<string, ControllerClass>> = {
    [G in keyof Api]: ControllerClient<InstanceType<Api[G]>>;
};

// export ClientError
declare class ClientError extends Error {
    readonly status: number;
    readonly problem: {
        type?: string;
        title?: string;
        status?: number;
        detail?: string;
        [key: string]: unknown;
    } | undefined;
    readonly response: Response;
    name: string;
    constructor(status: number, problem: {
        type?: string;
        title?: string;
        status?: number;
        detail?: string;
        [key: string]: unknown;
    } | undefined, response: Response);
}

// export ClientInput
type ClientInput<I> = Shape<Declared<I>>;

// export ClientManifest
type ClientManifest = Record<string, Record<string, {
    method: string;
    path: string;
    headers?: Record<string, string>;
    withStatus?: true;
    socket?: true;
}>>;

// export ClientOptions
interface ClientOptions {
    baseUrl?: string;
    headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
    fetch?: FetchLike;
    WebSocket?: WebSocketClass;
}

// export ClientRequest
interface ClientRequest<T = unknown> {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string | FormData;
    '~data'?: T;
}

// export ClientResult
type ClientResult<R> = Awaited<R> extends infer A ? [
    A
] extends [undefined | void] ? undefined : A extends AsyncIterable<infer E> ? AsyncIterable<Jsonify<E extends SseId | SsePing ? never : E extends SseMessage<infer D> ? D : E>> : A extends Response ? A extends TypedResponse<infer T> ? T : unknown : Jsonify<A> : never;

// export ClientSocket
interface ClientSocket<S = any> {
    readonly state: 'connecting' | 'open' | 'closed';
    send<E extends keyof Events<S, 'receive'> & string>(event: E, ...data: DataOf<In<Events<S, 'receive'>[E]>>): boolean;
    on(event: 'open', listener: () => void): () => void;
    on(event: 'close', listener: (closed: {
        code: number;
        reason: string;
        reconnecting: boolean;
    }) => void): () => void;
    on(event: 'error', listener: (problem: NonNullable<ClientError['problem']>) => void): () => void;
    on<E extends keyof Events<S, 'send'> & string>(event: E, listener: (data: Jsonify<Out<Events<S, 'send'>[E]>>) => void): () => void;
    close(): void;
}

// export GraphqlCallOptions
interface GraphqlCallOptions {
    signal?: AbortSignal;
    fetch?: FetchLike;
    headers?: Record<string, string>;
    name?: string;
    partial?: boolean;
}

// export GraphqlClient
interface GraphqlClient<S> {
    query<const Q extends Hint<Root<S, 'query'>>, const A extends [options?: GraphqlCallOptions] = []>(selection: Checked<Root<S, 'query'>, Q, 'query'>, ...options: Rest<A, GraphqlCallOptions>): Promise<Answered<ResultOf<Root<S, 'query'>, Q>, A[0]>>;
    mutation<const Q extends Hint<Root<S, 'mutation'>>, const A extends [options?: GraphqlCallOptions] = []>(selection: Checked<Root<S, 'mutation'>, Q, 'mutation'>, ...options: Rest<A, GraphqlCallOptions>): Promise<Answered<ResultOf<Root<S, 'mutation'>, Q>, A[0]>>;
    subscription<const Q extends Hint<Root<S, 'subscription'>>, const A extends [options?: GraphqlStreamOptions] = []>(selection: Checked<Root<S, 'subscription'>, Q, 'subscription'>, ...options: Rest<A, GraphqlStreamOptions>): AsyncIterable<Answered<ResultOf<Root<S, 'subscription'>, Q>, A[0]>>;
    document<K extends Kind, const Q extends Hint<Root<S, K>>>(kind: K, selection: Checked<Root<S, K>, Q, K>, name?: string): GraphqlDocument<ResultOf<Root<S, K>, Q>>;
    send<R, V, const A extends [options?: GraphqlCallOptions] = []>(document: TypedDocument<R, V>, ...rest: DocumentRest<NoInfer<V>, A, GraphqlCallOptions>): Promise<Answered<R, A[0]>>;
    listen<R, V, const A extends [options?: GraphqlStreamOptions] = []>(document: TypedDocument<R, V>, ...rest: DocumentRest<NoInfer<V>, A, GraphqlStreamOptions>): AsyncIterable<Answered<R, A[0]>>;
}

// export GraphqlClientOptions
interface GraphqlClientOptions extends Omit<ClientOptions, 'WebSocket'> {
    path?: string;
}

// export GraphqlCode
type GraphqlCode = 'BAD_REQUEST' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'UNPROCESSABLE' | 'TOO_MANY_REQUESTS' | 'INTERNAL' | 'TOO_DEEP' | 'TOO_MANY_FIELDS' | 'TOO_LARGE' | 'INTROSPECTION' | 'COST' | 'ARGUMENT_TOO_LARGE' | 'UNAVAILABLE';

// export GraphqlDocument
interface GraphqlDocument<R> {
    query: string;
    variables: Record<string, unknown>;
    operationName?: string;
    readonly '~result'?: R;
}

// export GraphqlDocumentClient
type GraphqlDocumentClient = Pick<GraphqlClient<unknown>, 'send' | 'listen'>;

// export GraphqlError
declare class GraphqlError extends ClientError {
    readonly errors: GraphqlFault[];
    readonly data: unknown;
    name: string;
    readonly code: GraphqlCode | (string & {}) | undefined;
    constructor(errors: GraphqlFault[], data: unknown, response: Response);
}

// export GraphqlExtensions
interface GraphqlExtensions {
}

// export GraphqlFault
interface GraphqlFault {
    message: string;
    path?: (string | number)[];
    locations?: {
        line: number;
        column: number;
    }[];
    extensions?: GraphqlExtensions & {
        code?: GraphqlCode | (string & {});
        status?: number;
        [key: string]: unknown;
    };
}

// export GraphqlSchema
type GraphqlSchema<S = unknown> = {
    query: string;
    mutation?: string;
    subscription?: string;
    types: Record<string, Record<string, readonly [type: string | null, args?: Record<string, string>]>>;
    readonly '~schema'?: S;
};

// export GraphqlStreamOptions
interface GraphqlStreamOptions extends GraphqlCallOptions {
    retry?: false;
}

// export Jsonify
type Jsonify<T> = T extends string | number | boolean | bigint | symbol | null | undefined ? T : T extends Date ? string : T extends ReadonlyArray<infer U> ? IsTuple<T> extends true ? {
    -readonly [K in keyof T]: Jsonify<T[K]>;
} : Jsonify<U>[] : T extends object ? {
    [K in keyof T]: Jsonify<T[K]>;
} : T;

// export Refusal
interface Refusal {
    status: number;
    message: string | undefined;
    reason?: string;
    issues: RefusalIssue[];
}

// export RefusalIssue
interface RefusalIssue {
    path: string;
    message: string;
    in?: string;
}

// export ResultOf
type ResultOf<T, S> = S extends {
    $on: infer C;
} ? T extends {
    __typename: infer N extends string;
} ? {
    [M in N]: Simplify<Plain<Omit<T, '__typename'> & {
        __typename: M;
    }, S> & (M extends keyof C ? (M extends keyof CasesOf<T> ? ResultOf<CasesOf<T>[M], C[M]> : {}) : {})>;
}[N] : never : Plain<T, S>;

// export Selection
type Selection<T> = {
    [K in Own<T> | `${string}:${Own<T>}` | ([CasesOf<T>] extends [never] ? never : '$on')]?: K extends '$on' ? {
        [N in keyof CasesOf<T>]?: Selection<CasesOf<T>[N]>;
    } : FieldOf<K> extends infer F extends Own<T> ? FieldSelection<T, F> | Skip : never;
};

// export TypedDocument
type TypedDocument<R = unknown, V = any> = (string | String | {
    readonly kind: string;
    readonly definitions: readonly unknown[];
}) & {
    __apiType?: (variables: V) => R;
};

// export WebSocketClass
type WebSocketClass = new (url: string, protocols?: string[]) => WebSocketLike;

// export WebSocketLike
interface WebSocketLike {
    send(data: string): void;
    close(): void;
    onopen: ((event: any) => void) | null;
    onmessage: ((event: any) => void) | null;
    onclose: ((event: any) => void) | null;
    onerror: ((event: any) => void) | null;
}

// export createClient
declare function createClient<Api extends Record<string, ControllerClass>>(manifest: ClientManifest, options?: ClientOptions): Client<Api>;

// export createGraphqlClient
declare function createGraphqlClient<S>(schema: GraphqlSchema<S>, options?: GraphqlClientOptions): GraphqlClient<S>;
declare function createGraphqlClient(options?: GraphqlClientOptions): GraphqlDocumentClient;

// export refusalIn
declare function refusalIn(response: Response): Promise<Refusal | undefined>;

// export refusalOf
declare function refusalOf(thrown: unknown): Refusal | undefined;

// internal Answered
type Answered<T, O> = O extends {
    partial: true;
} ? PartlyAnswered<T> : 'partial' extends keyof O ? true extends O['partial'] ? T | PartlyAnswered<T> : T : T;

// internal Apart
type Apart<T1, T2> = [CasesOf<T1> | CasesOf<T2>] extends [never] ? T1 extends {
    __typename: infer N1;
} ? T2 extends {
    __typename: infer N2;
} ? Differ<N1, N2> : false : false : false;

// internal ArgsOf
type ArgsOf<T, K> = T extends {
    $?: infer A;
} ? K extends keyof NonNullable<A> ? NonNullable<A>[K] : never : never;

// internal ArgumentFaults
type ArgumentFaults<C, V> = (Exclude<Needed<C>, keyof V> extends infer N ? N extends string ? `The argument '${N}' is missing` : never : never) | {
    [K in keyof V]-?: K extends keyof C ? V[K] extends C[K] ? never : C[K] extends `'${string}' is not an argument of ${string}` ? C[K] : `The argument '${Text<K>}' has another type` : never;
}[keyof V];

// internal Asked
type Asked<S> = {
    [K in keyof S]: K extends '$' | '$on' ? never : string extends NameOf<K> ? never : S[K] extends Skip ? never : K;
}[keyof S];

// internal BodyResult
type BodyResult<I, R> = '~schemas' extends keyof I ? NonNullable<I['~schemas']> extends {
    responses: infer M;
} ? DeclaredData<M[SuccessKey<M>]> : Unread<ClientResult<R>> : Unread<ClientResult<R>>;

// internal Call
type Call<F> = [SocketSchemas<F>] extends [never] ? RequestCall<F> : SocketCall<F>;

// internal CallResult
type CallResult<I, R> = '~schemas' extends keyof I ? NonNullable<I['~schemas']> extends {
    responses: infer M;
} ? {
    [K in keyof M]: {
        status: K;
        data: M[K] extends StandardSchemaV1 ? Jsonify<StandardSchemaV1.InferOutput<M[K]>> : undefined;
    };
}[keyof M] : ClientResult<R> : ClientResult<R>;

// internal CaseParts
type CaseParts<T, C, N extends keyof C> = N extends keyof CasesOf<T> ? IsOpen<C[N]> extends true ? never : [CasesOf<T>[N], C[N]] : never;

// internal CasesOf
type CasesOf<T> = T extends {
    $on?: infer C;
} ? NonNullable<C> : never;

// internal CasesWith
type CasesWith<T, F> = [CasesOf<T>] extends [never] ? never : {
    [N in keyof CasesOf<T>]: F extends Own<CasesOf<T>[N]> ? Text<N> : never;
}[keyof CasesOf<T>];

// internal CheckArguments
type CheckArguments<A, V, P extends string> = IsAny<V> extends true ? V : V extends object ? [A] extends [never] ? {
    [K in keyof V]: `'${Text<K>}' is not an argument of ${P}`;
} :
A & {
    [K in keyof V]: K extends keyof A ? CheckInput<A[K], V[K], `in the argument '${Text<K>}' of ${P}`> : `'${Text<K>}' is not an argument of ${P}`;
} : V extends undefined ? [A] extends [never] ? V : {} extends A ? V : NeedsArguments<Needed<A>, P> : `$ of ${P} is an object with its arguments`;

// internal CheckCase
type CheckCase<T, S, Rest, P extends string> = S extends object ? IsNothing<S> extends true ? NoFields<P> : {
    [K in keyof S]: true extends (IsOpen<S> extends true ? never : FieldsClash<T, S, K, Rest>) ? Clash<K, P> : CheckIn<T, S, K, P>;
} : S extends undefined ? S : NoFields<P>;

// internal CheckCases
type CheckCases<T, S, C, P extends string> = C extends object ? [keyof C] extends [never] ? OneCase<T> : {
    [N in keyof C]: N extends keyof CasesOf<T> ? CheckCase<CasesOf<T>[N], C[N], RestOf<T, S, C, N>, Text<N>> : `'${Text<N>}' is not a case of ${P}`;
} : C extends undefined ? C : OneCase<T>;

// internal CheckField
type CheckField<T, F extends Own<T>, V, P extends string> = IsAny<V> extends true ? V : [V] extends [Skip] ? V : IsOpen<Exclude<V, Skip>> extends true ? IsFor<FieldSelection<T, F>, V> extends true ? V : `What is given to ${P}.${F} is not a selection for it` : [Extract<V, Skip>] extends [never] ? CheckValue<T, F, V, `${P}.${F}`> : [V] extends [CheckValue<T, F, V, `${P}.${F}`>] ? V : Told<FaultsIn<CheckValue<T, F, Exclude<V, Skip>, `${P}.${F}`>, Exclude<V, Skip>>, `${P}.${F}`>;

// internal CheckIn
type CheckIn<T, S, K extends keyof S, P extends string> = K extends '$on' ? CheckCases<T, S, S[K], P> : true extends TwinClash<T, S, K> ? Clash<K, P> : CheckKey<T, K, S[K], P>;

// internal CheckInput
type CheckInput<A, V, W extends string> = unknown extends A ? V : IsAny<V> extends true ? V : V extends readonly (infer E)[] ? NonNullable<A> extends readonly (infer B)[] ? CheckInput<B, E, W>[] : A : V extends object ? NonNullable<A> extends object ? NonNullable<A> & {
    [K in keyof V]: K extends keyof NonNullable<A> ? CheckInput<NonNullable<A>[K], V[K], W> : `'${Text<K>}' is not ${W}`;
} : A : A;

// internal CheckKey
type CheckKey<T, K, V, P extends string> = FieldOf<K> extends Own<T> ? CheckField<T, FieldOf<K>, V, P> : NoField<T, FieldOf<K>, P>;

// internal CheckObject
type CheckObject<T, A, V, P extends string, Q extends string> = (IsNothing<V> extends true ? V extends {
    $on: infer C;
} ? keyof C : 'nothing' : never) extends infer Nothing ? [
    Nothing
] extends [never] ? {
    [K in keyof V]: K extends '$' ? CheckArguments<A, V[K], P> : CheckIn<T, V, K, Q>;
} : '$' extends keyof V ?
{
    [K in '$' & keyof V]: CheckArguments<A, V[K], P>;
} & {
    [N in `a field of ${Q}`]: true;
} : NoFields<Q> : never;

// internal CheckRoot
type CheckRoot<T, S, K extends Kind> = [T] extends [never] ? `The schema has no ${K}` : S extends object ? IsNothing<S> extends true ? NoFields<PlaceOf<T, K>> : {
    [F in keyof S]: K extends 'subscription' ? true extends NotAlone<S, F> ? 'A subscription asks for one field, which is not __typename' : CheckIn<T, S, F, PlaceOf<T, K>> : CheckIn<T, S, F, PlaceOf<T, K>>;
} : 'A selection is an object with fields';

// internal CheckValue
type CheckValue<T, F extends Own<T>, V, P extends string> = V extends Skip ? V : [Unwrap<T[F]>] extends [Composite] ? V extends true ? `${P} is an object: ask for its fields with { ... }` : V extends object ? HasArguments<ArgsOf<T, F>, V> extends true ? CheckObject<Unwrap<T[F]>, ArgsOf<T, F>, V, P, PlaceOf<Unwrap<T[F]>, P>> : NeedsArguments<Needed<ArgsOf<T, F>>, P> : NoSelection<P> : V extends true ? HasArguments<ArgsOf<T, F>, {}> extends true ? V : NeedsArguments<Needed<ArgsOf<T, F>>, P> : V extends object ? [ArgsOf<T, F>] extends [never] ? `${P} is a plain value and has no fields: ask for it with true` : HasArguments<ArgsOf<T, F>, V> extends true ? {
    [K in keyof V]: K extends '$' ? CheckArguments<ArgsOf<T, F>, V[K], P> : `${P} is a plain value and has no field '${Text<K>}'`;
} : NeedsArguments<Needed<ArgsOf<T, F>>, P> : NoSelection<P>;

// internal Checked
type Checked<T, Q, K extends Kind> = [Q] extends [null] ? Q : Same<Q, Hint<T>> extends true ? Selection<T> : CheckRoot<T, NoInfer<Q>, K>;

// internal Checking
type Checking<O, All> = O extends unknown ? [Exclude<keyof O, keyof All>] extends [never] ? All : {
    [K in keyof O]: K extends keyof All ? O[K] : `'${Text<K>}' is not an option of this call`;
} : never;

// internal Clash
type Clash<K, P extends string> = `'${Text<NameOf<K>>}' of ${P} clashes with another '${Text<NameOf<K>>}' here: give it another name, such as 'other:${Text<FieldOf<K>>}'`;

// internal Composite
type Composite = {
    __typename: string;
};

// internal Connection
interface Connection<S extends RouteSchemas = {}> {
    readonly id: string;
    readonly c: Context;
    send<E extends keyof Events<S, 'send'> & string>(event: E, ...data: DataOf<In<Events<S, 'send'>[E]>>): Promise<void>;
    join(room: string): void;
    leave(room: string): void;
    readonly rooms: ReadonlySet<string>;
    room(name: string): Room<S>;
    onClose(done: (closed: {
        code: number;
        reason: string;
    }) => void | Promise<void>): void;
    close(code?: number, reason?: string): void;
    readonly '~schemas'?: S;
}

// internal ControllerClass
type ControllerClass = abstract new (...args: any[]) => any;

// internal ControllerClient
type ControllerClient<C> = {
    [M in keyof C as C[M] extends (...args: any[]) => any ? M : never]: Call<C[M]>;
};

// internal DataOf
type DataOf<T> = undefined extends T ? [data?: T] : [data: T];

// internal DataOf 2
type DataOf<T> = undefined extends T ? [data?: T] : [data: T];

// internal Declared
type Declared<I> = '~schemas' extends keyof I ? NonNullable<I['~schemas']> extends infer S ? {
    [K in keyof S & PartKey as S[K] extends StandardSchemaV1 ? K : never]: S[K] extends StandardSchemaV1 ? StandardSchemaV1.InferInput<S[K]> : never;
} : never : {
    [K in keyof I & PartKey as IsLoose<I[K]> extends true ? never : K]: I[K];
};

// internal DeclaredData
type DeclaredData<S> = S extends StandardSchemaV1 ? Jsonify<StandardSchemaV1.InferOutput<S>> : undefined;

// internal Differ
type Differ<A, B> = [A] extends [B] ? ([B] extends [A] ? false : true) : true;

// internal DocumentRest
type DocumentRest<V, A extends unknown[], All> = [A] extends [null] ? [variables: V, ...options: A] : {} extends V ? [variables?: NoVariables<V> | undefined, ...options: Rest<A, All>] : [variables: V, ...options: Rest<A, All>];

// internal Events
type Events<S, K extends 'receive' | 'send'> = 0 extends 1 & S ? any : S extends Record<K, infer M> ? M : {};

// internal Events 2
type Events<S, K extends 'receive' | 'send'> = 0 extends 1 & S ? any : S extends Record<K, infer M> ? M : {};

// internal FaultsIn
type FaultsIn<C, V> = C extends string ? C extends Skip ? never : C : C extends object ? IsOpen<C> extends true ? never : {
    [K in keyof C]-?: K extends keyof V ? K extends '$' ? V[K] extends C[K] ? never : C[K] extends string ? C[K] : ArgumentFaults<C[K], V[K]> : FaultsIn<C[K], V[K]> : `Ask for ${Text<K>} here`;
}[keyof C] : never;

// internal FetchLike
type FetchLike = (input: string, init: RequestInit) => Response | Promise<Response>;

// internal FieldClash
type FieldClash<T1, F1, V1, T2, F2, V2, X> = F1 extends keyof T1 ? F2 extends keyof T2 ? X extends true ? ShapeClash<T1, F1, V1, T2, F2, V2, X> : true extends Differ<F1, F2> ? true : '$' extends keyof V1 | keyof V2 ? true : ShapeClash<T1, F1, V1, T2, F2, V2, X> : never : never;

// internal FieldOf
type FieldOf<K> = K extends `${string}:${infer F}` ? F : K;

// internal FieldSelection
type FieldSelection<T, K extends keyof T> = [Unwrap<T[K]>] extends [Composite] ? Selection<Unwrap<T[K]>> & WithArgs<ArgsOf<T, K>> : [ArgsOf<T, K>] extends [never] ? true : {} extends ArgsOf<T, K> ? true | {
    $?: ArgsOf<T, K>;
} : {
    $: ArgsOf<T, K>;
};

// internal FieldsClash
type FieldsClash<T1, S1, K extends keyof S1, Parts, X = false> = K extends '$' | '$on' ? never : Parts extends [infer T2, infer S2] ? {
    [K2 in Named<S2, K>]: [Exclude<S1[K], Skip>] extends [never] ? never : [Exclude<S2[K2], Skip>] extends [never] ? never : FieldClash<T1, FieldOf<K>, Exclude<S1[K], Skip>, T2, FieldOf<K2>, Exclude<S2[K2], Skip>, X extends true ? true : Apart<T1, T2>>;
}[Named<S2, K>] : never;

// internal HasArguments
type HasArguments<A, V> = [A] extends [never] ? true : {} extends A ? true : V extends {
    $: unknown;
} ? true : false;

// internal Hint
type Hint<T> = object | ([T] extends [never] ? never : Selection<T>);

// internal In
type In<T> = T extends StandardSchemaV1 ? StandardSchemaV1.InferInput<T> : never;

// internal In 2
type In<T> = T extends StandardSchemaV1 ? StandardSchemaV1.InferInput<T> : never;

// internal IsAny
type IsAny<V> = 0 extends 1 & V ? true : false;

// internal IsFor
type IsFor<F, V> = [V] extends [F | Skip] ? [Exclude<keyof Exclude<V, Skip>, keyof F | '$'>] extends [never] ? true : false : false;

// internal IsLoose
type IsLoose<T> = 0 extends 1 & T ? true : unknown extends T ? true : [T] extends [undefined] ? true : string extends keyof T ? true : false;

// internal IsNothing
type IsNothing<S> = IsOpen<S> extends true ? false : [Asked<S>] extends [never] ? S extends {
    $on: infer C;
} ? [{
    [N in keyof C]: C[N] extends Skip ? never : N;
}[keyof C]] extends [never] ? true : false : true : false;

// internal IsOpen
type IsOpen<S> = '~:__typename' extends keyof S ? true : false;

// internal IsTuple
type IsTuple<T extends ReadonlyArray<unknown>> = number extends T['length'] ? T extends readonly [unknown, ...unknown[]] | readonly [...unknown[], unknown] ? true : false : true;

// internal Kind
type Kind = OperationKind;

// internal LeafOf
type LeafOf<T, F extends keyof T> = F extends '__typename' ? string : T extends {
    $leaf?: infer L;
} ? F extends keyof NonNullable<L> ? NonNullable<L>[F] : T[F] : T[F];

// internal LooseInput
interface LooseInput {
    params: Record<string, string | number>;
    query: Record<string, unknown>;
    headers: Record<string, string>;
    cookies: Record<string, string | number | boolean>;
    body: unknown;
}

// internal NameOf
type NameOf<K> = K extends `${infer A}:${string}` ? A : K;

// internal Named
type Named<S, K> = NameOf<K> extends infer N extends string ? Extract<keyof S, N | `${N}:${string}`> : never;

// internal Needed
type Needed<A> = {
    [K in keyof A]-?: {} extends Pick<A, K> ? never : K;
}[keyof A];

// internal NeedsArguments
type NeedsArguments<N, P extends string> = `${P} needs the argument '${Text<N>}' in $`;

// internal NoField
type NoField<T, F, P extends string> = [CasesWith<T, F>] extends [never] ? `'${Text<F>}' is not a field of ${P}` : `'${Text<F>}' is a field of ${CasesWith<T, F>}, and not of ${P}: ask for it in $on`;

// internal NoFields
type NoFields<P extends string> = `Ask for a field of ${P} here`;

// internal NoSelection
type NoSelection<P extends string> = `${P} is true, an object, or false to leave it out`;

// internal NoVariables
type NoVariables<V> = unknown extends V ? V : [keyof V] extends [never] ? {
    [name: string]: never;
} : V;

// internal NotAlone
type NotAlone<S, F> = IsOpen<S> extends true ? false : F extends Asked<S> ? [Exclude<Asked<S>, F>] extends [never] ? FieldOf<F> extends '__typename' ? true : false : true : false;

// internal OneCase
type OneCase<T> = {
    [N in keyof CasesOf<T>]: {
        [M in N]: Selection<CasesOf<T>[N]>;
    };
}[keyof CasesOf<T>];

// internal OperationKind
type OperationKind = 'query' | 'mutation' | 'subscription';

// internal OrForm
type OrForm<K, T> = K extends 'body' ? T | FormData | URLSearchParams : T;

// internal Out
type Out<T> = T extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<T> : never;

// internal Own
type Own<T> = Exclude<keyof T, '$' | '$on' | '$leaf'> & string;

// internal PartKey
type PartKey = keyof LooseInput;

// internal PartlyAnswered
type PartlyAnswered<T> = {
    data: T | null;
    errors: GraphqlFault[];
};

// internal PartsClash
type PartsClash<P1, P2, X> = P1 extends [infer T1, infer S1] ? {
    [K in keyof S1]-?: FieldsClash<T1, S1, K, P2, X>;
}[keyof S1] : never;

// internal PartsOf
type PartsOf<T, S> = IsOpen<S> extends true ? never : [T, S] | (S extends {
    $on: infer C;
} ? CaseParts<T, C, keyof C> : never);

// internal PlaceOf
type PlaceOf<T, P extends string> = [CasesOf<T>] extends [never] ? T extends {
    __typename: infer N extends string;
} ? N : P : P;

// internal Plain
type Plain<T, S> = Simplify<{
    [K in Asked<S> & Sure<S> as NameOf<K>]: FieldOf<K> extends keyof T ? Value<T[FieldOf<K>], S[K]> : never;
} & {
    [K in Exclude<Asked<S>, Sure<S>> as NameOf<K>]?: FieldOf<K> extends keyof T ? Value<T[FieldOf<K>], Exclude<S[K], Skip>> : never;
}>;

// internal RequestCall
type RequestCall<F> = F extends (input: infer I, ...rest: any[]) => infer R ? {} extends ClientInput<I> ? {
    (input?: ClientInput<I>, options?: CallOptions): Promise<CallResult<I, R>>;
    request(input?: ClientInput<I>, options?: Pick<CallOptions, 'headers'>): ClientRequest<BodyResult<I, R>>;
} : {
    (input: ClientInput<I>, options?: CallOptions): Promise<CallResult<I, R>>;
    request(input: ClientInput<I>, options?: Pick<CallOptions, 'headers'>): ClientRequest<BodyResult<I, R>>;
} : never;

// internal Rest
type Rest<A extends unknown[], All> = [A] extends [null] ? A : A extends [] ? [options?: All] : [options?: Checking<A[0], All>];

// internal RestOf
type RestOf<T, S, C, N> = IsOpen<S> extends true ? never : [T, Omit<S, '$on'>] | CaseParts<T, C, Exclude<keyof C, N>>;

// internal Room
interface Room<S extends RouteSchemas = {}> {
    send<E extends keyof Events<S, 'send'> & string>(event: E, ...data: DataOf<In<Events<S, 'send'>[E]>>): Promise<void>;
    except(socket: Connection<any>): Room<S>;
}

// internal Root
type Root<S, K extends Kind> = S extends {
    [Each in K]: infer T;
} ? T : never;

// internal Same
type Same<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => (X extends B ? 1 : 2) ? true : false;

// internal Shape
type Shape<D> = Simplify<{
    [K in keyof D as {} extends D[K] ? never : K]: OrForm<K, D[K]>;
} & {
    [K in keyof D as {} extends D[K] ? K : never]?: OrForm<K, D[K]>;
} & {
    [K in Exclude<PartKey, keyof D>]?: LooseInput[K];
}>;

// internal ShapeClash
type ShapeClash<T1, F1 extends keyof T1, V1, T2, F2 extends keyof T2, V2, X> = [Unwrap<T1[F1]>] extends [
    Composite
] ? [Unwrap<T2[F2]>] extends [Composite] ? true extends Differ<Wrap<T1[F1], 1>, Wrap<T2[F2], 1>> ? true : PartsClash<PartsOf<Unwrap<T1[F1]>, V1>, PartsOf<Unwrap<T2[F2]>, V2>, X> : true : [Unwrap<T2[F2]>] extends [Composite] ? true : Differ<LeafOf<T1, F1>, LeafOf<T2, F2>>;

// internal Simplify
type Simplify<T> = {
    [K in keyof T]: T[K];
} & {};

// internal Simplify 2
type Simplify<T> = {
    [K in keyof T]: T[K];
} & {};

// internal Skip
type Skip = false | null | undefined | '' | 0;

// internal SocketCall
type SocketCall<F> = F extends (input: infer I, ...rest: any[]) => unknown ? {} extends SocketInput<I> ? (input?: SocketInput<I>) => ClientSocket<SocketSchemas<F>> : (input: SocketInput<I>) => ClientSocket<SocketSchemas<F>> : never;

// internal SocketInput
type SocketInput<I> = Omit<ClientInput<I>, 'headers' | 'cookies' | 'body'>;

// internal SocketSchemas
type SocketSchemas<F> = F extends (...args: infer A) => unknown ? A extends [unknown, infer Second, ...unknown[]] ? 0 extends 1 & Second ? never : Second extends Connection<any> ? NonNullable<Second['~schemas']> : never : never : never;

// internal SuccessKey
type SuccessKey<M> = {
    [K in keyof M]: `${K & (string | number)}` extends `2${string}` ? K : never;
}[keyof M];

// internal Sure
type Sure<S> = {
    [K in keyof S]: K extends '$' | '$on' ? never : [Extract<S[K], Skip>] extends [never] ? K : never;
}[keyof S];

// internal Text
type Text<K> = K extends string | number ? `${K}` : 'this';

// internal Told
type Told<M, P extends string> = [M] extends [never] ? `Something in ${P} does not fit` : M;

// internal TwinClash
type TwinClash<T, S, K extends keyof S> = IsOpen<S> extends true ? never : [Exclude<Named<S, K>, K>] extends [never] ? never : FieldsClash<T, S, K, [T, Omit<S, K>]>;

// internal Unread
type Unread<T> = T extends AsyncIterable<unknown> ? ReadableStream<Uint8Array> : T;

// internal Unwrap
type Unwrap<T> = 0 extends 1 & T ? unknown : T extends null | undefined ? never : T extends readonly (infer U)[] ? Unwrap<U> : T;

// internal Value
type Value<T, S> = [Unwrap<T>] extends [Composite] ? Wrap<T, ResultOf<Unwrap<T>, S>> : T;

// internal WithArgs
type WithArgs<A> = [A] extends [never] ? {} : {} extends A ? {
    $?: A;
} : {
    $: A;
};

// internal Wrap
type Wrap<T, R> = T extends null | undefined ? T : T extends readonly (infer U)[] ? Wrap<U, R>[] : R;

// external Context from 'hono'

// external StandardSchemaV1 from '@standard-schema/spec'

// external TypedResponse from 'hono'

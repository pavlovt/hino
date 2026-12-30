// The public types of `hinojs/brace-auth`. Written by `pnpm api:update`: do not edit.

// export ApiKeyOf
type ApiKeyOf<A extends BraceAuthInstance> = NonNullable<Awaited<ReturnType<NonNullable<A['userForApiKey']>>>>['key'];

// export BraceAuth
declare const BraceAuth: Token<BraceAuthInstance<unknown>>;

// export BraceAuthInstance
interface BraceAuthInstance<U = unknown> {
    routes: Hono<any, any, any>;
    userOf(c: Context): U | undefined | Promise<U | undefined>;
    mustSetUpTwoFactor(userId: string): boolean | Promise<boolean>;
    ready?: Promise<unknown>;
    userForApiKey?(key: unknown): MaybePromise<{
        user: U;
        key: unknown;
    } | undefined>;
    session: {
        refuses?(c: Context): boolean;
    };
}

// export BraceAuthOptions
interface BraceAuthOptions<A extends BraceAuthInstance, T = UserOf<A>> {
    auth: () => A | Promise<A>;
    path?: string;
    routers?: (auth: A) => ReadonlyArray<Hono<any, any, any>>;
    authenticator?: (own: Authenticator<UserOf<A>>) => Authenticator<T>;
    roles?: (user: T) => readonly string[];
    permissions?: NonNullable<AuthOptions<T>['permissions']>;
    apiKeys?: boolean | {
        header: string;
    };
    crossSite?: boolean;
    problems?: boolean;
    bodyLimit?: number | false;
}

// export TwoFactorReady
declare class TwoFactorReady implements CanActivate {
    canActivate(context: ExecutionContext): Promise<boolean>;
}

// export UserOf
type UserOf<A extends BraceAuthInstance> = NonNullable<Awaited<ReturnType<A['userOf']>>>;

// export apiKeyOf
declare function apiKeyOf<A extends BraceAuthInstance>(c: Context): ApiKeyOf<A> | undefined;

// export braceAuthPlugin
declare function braceAuthPlugin<A extends BraceAuthInstance, T = UserOf<A>>(options: BraceAuthOptions<A, T>): Plugin;

// export braceAuthToken
declare function braceAuthToken<A extends BraceAuthInstance>(): Token<A>;

// export userKey
declare function userKey<A extends BraceAuthInstance>(): CallerKey<UserOf<A>>;

// internal AuthOptions
interface AuthOptions<T> {
    authenticator: () => Authenticator<T> | Promise<Authenticator<T>>;
    roles?: (caller: T) => readonly string[];
    permissions?: () => PermissionRule<T>;
}

// internal Authenticator
interface Authenticator<T = unknown> {
    authenticate(c: Context): T | null | undefined | Promise<T | null | undefined>;
    readonly challenge?: string;
    has?(c: Context): boolean;
    crossSiteSafe?(c: Context): boolean;
    once?(c: Context): boolean;
}

// internal CallerKey
interface CallerKey<T> extends ContextKey<T> {
    readonly caller: true;
}

// internal MaybePromise
type MaybePromise<T> = T | Promise<T>;

// internal PermissionDecision
interface PermissionDecision {
    readonly 'made with decide() of definePermissions()': true;
}

// internal PermissionRule
type PermissionRule<T = any> = (caller: T, c: Context) => PermissionDecision | Promise<PermissionDecision>;

// external Context from 'hono'

// external Hono from 'hono'

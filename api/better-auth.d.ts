// The public types of `hinojs/better-auth`. Written by `pnpm api:update`: do not edit.

// export BetterAuth
declare const BetterAuth: Token<BetterAuthInstance>;

// export BetterAuthInstance
interface BetterAuthInstance {
    handler: (request: Request) => Promise<Response>;
    api: {
        getSession: (context: any) => Promise<any>;
    };
    $context: Promise<{
        options: object;
    }>;
    $Infer: {
        Session: unknown;
    };
}

// export BetterAuthOptions
interface BetterAuthOptions<A extends BetterAuthInstance, T = SessionOf<A>> {
    auth: () => A | Promise<A>;
    authenticator?: (own: Authenticator<SessionOf<A>>) => Authenticator<T>;
    roles?: ((session: T) => readonly string[]) | false;
    permissions?: NonNullable<AuthOptions<T>['permissions']>;
    crossSite?: boolean;
    bodyLimit?: number | false;
}

// export SessionOf
type SessionOf<A extends BetterAuthInstance> = NonNullable<A['$Infer']['Session']>;

// export betterAuthPlugin
declare function betterAuthPlugin<A extends BetterAuthInstance, T = SessionOf<A>>(options: BetterAuthOptions<A, T>): Plugin;

// export betterAuthToken
declare function betterAuthToken<A extends BetterAuthInstance>(): Token<A>;

// export sessionKey
declare function sessionKey<A extends BetterAuthInstance>(): CallerKey<SessionOf<A>>;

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

// internal PermissionDecision
interface PermissionDecision {
    readonly 'made with decide() of definePermissions()': true;
}

// internal PermissionRule
type PermissionRule<T = any> = (caller: T, c: Context) => PermissionDecision | Promise<PermissionDecision>;

// external Context from 'hono'

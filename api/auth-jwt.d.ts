// The public types of `hinojs/auth/jwt`. Written by `pnpm api:update`: do not edit.

// export JwksOptions
interface JwksOptions {
    url?: string | (() => string);
    allowHttp?: boolean;
    keys?: Jwk[];
    algorithms: readonly AsymmetricAlgorithm[];
    cacheFor?: number;
    cooldown?: number;
    timeout?: number;
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

// export JwtAuthOptions
type JwtAuthOptions<T> = JwtOptions & Pick<AuthOptions<T>, 'roles' | 'permissions'>;

// export JwtOptions
type JwtOptions = JwtCommon & (WithSecret | WithJwks);

// export jwtAuth
declare function jwtAuth<T = JWTPayload>(options: JwtAuthOptions<T>): Plugin;

// export jwtAuthenticator
declare function jwtAuthenticator<T = JWTPayload>(options: JwtOptions): SelectiveAuthenticator<T>;

// internal AlgOrOptions
type AlgOrOptions = Parameters<typeof verify>[2];

// internal Algorithm
type Algorithm = Extract<AlgOrOptions, string>;

// internal AsymmetricAlgorithm
type AsymmetricAlgorithm = JwksVerifyOptions['allowedAlgorithms'][number];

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

// internal Checks
type Checks = Omit<Exclude<AlgOrOptions, string>, 'alg'>;

// internal Jwk
type Jwk = NonNullable<JwksVerifyOptions['keys']>[number];

// internal JwksVerifyOptions
type JwksVerifyOptions = Parameters<typeof verifyWithJwks>[1];

// internal JwtCommon
interface JwtCommon {
    cookie?: string;
    verify?: Checks;
    requireExp?: boolean;
}

// internal Key
type Key = Parameters<typeof verify>[1];

// internal PermissionDecision
interface PermissionDecision {
    readonly 'made with decide() of definePermissions()': true;
}

// internal PermissionRule
type PermissionRule<T = any> = (caller: T, c: Context) => PermissionDecision | Promise<PermissionDecision>;

// internal SelectiveAuthenticator
type SelectiveAuthenticator<T> = Authenticator<T> & {
    has(c: Context): boolean;
};

// internal WithJwks
interface WithJwks {
    jwks: JwksOptions;
    secret?: never;
    alg?: never;
}

// internal WithSecret
interface WithSecret {
    secret: Key | (() => Key);
    alg: Algorithm;
    jwks?: never;
}

// external Context from 'hono'

// external JWTPayload from 'hono/utils/jwt/types'

// external verify from 'hono/jwt'

// external verifyWithJwks from 'hono/jwt'

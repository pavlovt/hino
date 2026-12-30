// The public types of `hinojs/auth`. Written by `pnpm api:update`: do not edit.

// export AUTHENTICATOR
declare const AUTHENTICATOR: import(".").Token<Authenticator<unknown>>;

// export Auth
declare class Auth {
    constructor();
    caller(c: Context): Promise<unknown>;
    find<T>(c: Context, key: CallerKey<T>): Promise<T | undefined>;
    require(c: Context): Promise<unknown>;
    _callerNow(c: Context): Promise<unknown>;
    _refusal(): UnauthorizedException;
}

// export AuthOptions
interface AuthOptions<T> {
    authenticator: () => Authenticator<T> | Promise<Authenticator<T>>;
    roles?: (caller: T) => readonly string[];
    permissions?: () => PermissionRule<T>;
}

// export Authenticator
interface Authenticator<T = unknown> {
    authenticate(c: Context): T | null | undefined | Promise<T | null | undefined>;
    readonly challenge?: string;
    has?(c: Context): boolean;
    crossSiteSafe?(c: Context): boolean;
    once?(c: Context): boolean;
}

// export CallerKey
interface CallerKey<T> extends ContextKey<T> {
    readonly caller: true;
}

// export CallerOf
type CallerOf<A> = A extends Authenticator<infer T> ? T : never;

// export CallerPermissions
interface CallerPermissions<P> {
    can<R extends keyof P & string>(resource: R, action: ActionOfOne<P, R>, ...subject: Subject<P[R]>): boolean;
    require<R extends keyof P & string>(resource: R, action: ActionOfOne<P, R>, ...subject: Subject<P[R]>): void;
    canSome<R extends OfRecords<P>>(resource: R, action: ActionOfOne<P, R>): boolean;
}

// export PermissionChecks
interface PermissionChecks<P> {
    of(c: Context): Promise<CallerPermissions<P>>;
}

// export PermissionDecision
interface PermissionDecision {
    readonly 'made with decide() of definePermissions()': true;
}

// export PermissionDecorator
type PermissionDecorator<P> = <R extends keyof P & string>(resource: R, action: ActionOfOne<P, R>) => PermissionUse;

// export PermissionGuard
interface PermissionGuard extends Class<CanActivate> {
    readonly permission: {
        readonly resource: string;
        readonly action: string;
    };
}

// export PermissionKinds
type PermissionKinds<P> = {
    [R in keyof P]: Kind<P[R]>;
};

// export PermissionNeed
type PermissionNeed<P> = {
    [R in Resource<P>]: {
        readonly resource: R;
        readonly action: ActionOf<P, R>;
        readonly subject?: P[R] extends {
            subject: infer S;
        } ? S : never;
    };
}[Resource<P>];

// export PermissionRule
type PermissionRule<T = any> = (caller: T, c: Context) => PermissionDecision | Promise<PermissionDecision>;

// export PermissionUse
interface PermissionUse extends ClassOrMethodDecorator {
    readonly guard: PermissionGuard;
}

// export RolesGuard
declare class RolesGuard implements CanActivate {
    canActivate(context: ExecutionContext): Promise<boolean>;
}

// export SelectiveAuthenticator
type SelectiveAuthenticator<T> = Authenticator<T> & {
    has(c: Context): boolean;
};

// export SignedIn
declare class SignedIn implements CanActivate {
    canActivate(context: ExecutionContext): Promise<boolean>;
}

// export auth
declare function auth<T>(options: AuthOptions<T>): Plugin;

// export callerKey
declare function callerKey<T>(): CallerKey<T>;

// export definePermissions
declare function definePermissions<P extends PermissionKinds<P> = {}>(): {
    readonly Permission: PermissionDecorator<P>;
    readonly Access: InjectionToken<PermissionChecks<P>>;
    readonly decide: (decide: (need: PermissionNeed<P>) => boolean) => PermissionDecision & ((need: PermissionNeed<P>) => boolean);
};

// export firstOf
declare function firstOf<const A extends readonly [
    SelectiveAuthenticator<any>,
    ...SelectiveAuthenticator<any>[],
    Authenticator<any>
]>(...authenticators: A): Authenticator<CallerOf<A[number]>>;

// export signedInAs
declare function signedInAs<T>(caller: T | null | ((c: Context) => T | null | Promise<T | null>)): ValueProvider<Authenticator>;

// internal ActionOf
type ActionOf<P, R extends keyof P> = P[R] extends {
    actions: infer A extends string;
} ? A : never;

// internal ActionOfOne
type ActionOfOne<P, R extends keyof P> = true extends IsUnion<R> ? 'ask about one resource at a time: check which one it is first' : ActionOf<P, R>;

// internal IsUnion
type IsUnion<R, All = R> = R extends unknown ? ([All] extends [R] ? false : true) : never;

// internal Kind
type Kind<K> = K extends {
    actions: string;
} ? [Exclude<keyof K, 'actions' | 'subject'>] extends [never] ? K extends {
    subject: infer S;
} ? 0 extends 1 & S ? unknown : undefined extends S ? 'the subject is one record: write it without ? and without undefined' : unknown : 'subject' extends keyof K ? 'the subject is one record: write it without ? and without undefined' : unknown : 'a resource has `actions` and `subject`, and nothing else' : 'a resource needs its `actions`';

// internal OfRecords
type OfRecords<P> = {
    [R in Resource<P>]: P[R] extends {
        subject: unknown;
    } ? R : never;
}[Resource<P>];

// internal Resource
type Resource<P> = keyof P & string;

// internal Subject
type Subject<K> = K extends {
    subject: infer S;
} ? [subject: S] : [];

// external Context from 'hono'

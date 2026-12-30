// The public types of `hinojs/webhooks`. Written by `pnpm api:update`: do not edit.

// export WebhookScheme
interface WebhookScheme {
    header: string;
    prefix?: string;
    encoding?: 'hex' | 'base64';
    timestamp?: {
        header: string;
    } | {
        prefix: string;
    };
    signed?: string;
    id?: string;
}

// export WebhookSender
type WebhookSender = 'standard' | 'svix' | 'stripe' | 'github' | 'slack';

// export WebhookSignatureOptions
interface WebhookSignatureOptions {
    secret: string | readonly string[] | (() => string | readonly string[]);
    tolerance?: number;
    scheme?: WebhookSender | WebhookScheme;
    once?: IdempotencyStore | (() => IdempotencyStore);
    keep?: number;
}

// export webhookSignature
declare function webhookSignature(options: WebhookSignatureOptions): GuardFunction;

// internal IdempotencyRecord
interface IdempotencyRecord {
    request: string;
    response?: string | undefined;
}

// internal IdempotencyStore
interface IdempotencyStore {
    claim(key: string, owner: string, request: string, lifetime: number): IdempotencyRecord | undefined | PromiseLike<IdempotencyRecord | undefined>;
    keep(key: string, owner: string, record: Required<IdempotencyRecord>, lifetime: number): boolean | PromiseLike<boolean>;
    release(key: string, owner: string): void | PromiseLike<void>;
}

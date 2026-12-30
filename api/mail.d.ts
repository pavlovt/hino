// The public types of `hinojs/mail`. Written by `pnpm api:update`: do not edit.

// export MailAddress
type MailAddress = string | {
    name?: string;
    address: string;
};

// export MailAttachment
type MailAttachment = {
    filename: string;
    contentType?: string;
} & ({
    content: string | Uint8Array;
    key?: never;
} | {
    key: string;
    content?: never;
});

// export MailError
declare class MailError extends Error {
    readonly code: string;
    readonly responseCode?: number | undefined;
    readonly permanent: boolean;
    readonly reason?: string | undefined;
    name: string;
    constructor(code: string,
    responseCode?: number | undefined,
    permanent?: boolean,
    reason?: string | undefined);
}

// export MailMessage
interface MailMessage {
    to: MailAddress | MailAddress[];
    subject: string;
    text?: string;
    html?: string;
    from?: MailAddress;
    replyTo?: MailAddress;
    attachments?: MailAttachment[];
}

// export MailOptions
interface MailOptions {
    transport: MailTransport;
    from: MailAddress;
}

// export MailTransport
interface MailTransport {
    send(mail: TransportMail): Promise<{
        rejected?: Refused[];
    } | undefined>;
    close?(): void | Promise<void>;
}

// export Mailbox
interface Mailbox {
    name?: string;
    address: string;
}

// export Mailer
declare class Mailer {
     _options: MailOptions;
     _storage: Storage | undefined;
    send(message: MailMessage, via?: {
        outbox?: Pick<Outbox, 'add'>;
    }): Promise<{
        messageId: string;
    }>;
    sendNow(message: MailMessage): Promise<{
        messageId: string;
        rejected: string[];
    }>;
    _consume(job: OutgoingMail, context: JobContext): Promise<void>;
    onApplicationShutdown(): Promise<void>;
}

// export OutgoingMail
interface OutgoingMail {
    messageId: string;
    from: Mailbox;
    to: Mailbox[];
    subject: string;
    text?: string;
    html?: string;
    replyTo?: Mailbox;
    attachments?: MailAttachment[];
    envelope?: string[];
}

// export Refused
interface Refused {
    address: string;
    responseCode?: number;
}

// export TransportMail
interface TransportMail extends Omit<OutgoingMail, 'attachments'> {
    attachments?: Array<{
        filename: string;
        contentType?: string;
        content: string | Uint8Array;
    }>;
}

// export mail
declare function mail(options: MailOptions): Plugin;

// export memoryMail
declare function memoryMail(): MailTransport & {
    readonly sent: TransportMail[];
};

// internal AddOptions
interface AddOptions extends QueueDefaults {
    delay?: number;
    id?: string;
}

// internal DatabaseService
interface DatabaseService<R extends AnyRelations> extends DatabaseServiceOf<Db<R>, TransactionOptions> {
}

// internal DatabaseServiceOf
interface DatabaseServiceOf<Db, TransactionOptions> extends HealthIndicator, OnApplicationShutdown {
    readonly db: Db;
    readonly root: Db;
    readonly inTransaction: boolean;
    transaction<T>(fn: (tx: Db) => Promise<T>, config?: TransactionOptions): Promise<T>;
    afterCommit(fn: () => unknown): void;
}

// internal Db
type Db<R extends AnyRelations> = PgAsyncDatabase<PgQueryResultHKT, R>;

// internal EventType
declare class EventType<T = unknown> {
    readonly name: string;
    readonly __payload?: T;
    constructor(name: string);
}

// internal JobContext
interface JobContext {
    readonly id: string;
    readonly queue: string;
    readonly attempt: number;
    readonly attempts: number;
}

// internal KINDS
declare const KINDS: readonly ['job', 'emit', 'broadcast'];

// internal Outbox
declare class Outbox {
    protected readonly held: boolean;
    add<In>(queue: QueueDefinition<In, any>, payload: In, options?: AddOptions): Promise<{
        id: string;
    }>;
    emit<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>;
    emit(event: string, payload?: unknown): Promise<void>;
    broadcast<T>(event: EventType<T>, ...payload: T extends void ? [] : [payload: T]): Promise<void>;
    broadcast(event: string, payload?: unknown): Promise<void>;
    messages(only?: {
        failed?: boolean;
    }): Promise<OutboxMessage[]>;
    retry(ids?: string | readonly string[]): Promise<number>;
    flush(): Promise<void>;
    _link(app: App, { database, table, maxAttempts }: OutboxOptions): void;
    _start(): Promise<void>;
    _stop(): Promise<void>;
}

// internal OutboxKind
type OutboxKind = (typeof KINDS)[number];

// internal OutboxMessage
interface OutboxMessage {
    id: string;
    kind: OutboxKind;
    name: string;
    payload: unknown;
    attempts: number;
    failed?: {
        at: Date;
        error: string;
    };
}

// internal OutboxOptions
interface OutboxOptions {
    database: Class<DatabaseService<any>>;
    table: OutboxTable;
    maxAttempts?: number;
}

// internal OutboxTable
type OutboxTable = ReturnType<typeof outboxTable>;

// internal PutOptions
interface PutOptions {
    contentType: string;
}

// internal QueueDefaults
interface QueueDefaults {
    attempts?: number;
    backoff?: number;
}

// internal QueueDefinition
declare class QueueDefinition<In = unknown, Out = In> {
    readonly name: string;
    readonly schema: StandardSchemaV1 | undefined;
    readonly defaults: QueueDefaults;
    readonly __types?: [In, Out];
    constructor(name: string, schema: StandardSchemaV1 | undefined, defaults: QueueDefaults);
}

// internal SignDownloadOptions
interface SignDownloadOptions {
    expiresIn: number;
    filename?: string;
}

// internal SignUploadOptions
interface SignUploadOptions {
    expiresIn: number;
    contentType: string;
    size: number;
}

// internal SignedUpload
interface SignedUpload {
    readonly url: string;
    readonly method: 'PUT';
    readonly headers: Readonly<Record<string, string>>;
}

// internal Storage
declare class Storage {
    constructor(adapter: StorageAdapter);
    put(key: string, body: StorageBody, options?: {
        contentType?: string;
    }): Promise<void>;
    get(key: string): Promise<StoredFile | undefined>;
    delete(key: string): Promise<void>;
    signDownload(key: string, options: SignDownloadOptions): Promise<string>;
    signUpload(key: string, options: SignUploadOptions): Promise<SignedUpload>;
}

// internal StorageAdapter
interface StorageAdapter {
    put(key: string, body: ReadableStream<Uint8Array> | Uint8Array, options: PutOptions): Promise<void>;
    get(key: string): Promise<StoredFile | undefined>;
    delete(key: string): Promise<void>;
    signDownload?(key: string, options: SignDownloadOptions): Promise<string>;
    signUpload?(key: string, options: SignUploadOptions): Promise<SignedUpload>;
}

// internal StorageBody
type StorageBody = ReadableStream<Uint8Array> | Uint8Array | string;

// internal StoredFile
interface StoredFile {
    readonly stream: ReadableStream<Uint8Array>;
    readonly size: number;
    readonly contentType: string;
}

// internal TransactionOptions
type TransactionOptions = PgTransactionConfig & {
    retry?: number;
};

// internal outboxTable
declare function outboxTable(name?: string): import("drizzle-orm/pg-core").PgTableWithColumns<{
    name: string;
    schema: undefined;
    columns: {
        id: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").HasIdentity<import("drizzle-orm/pg-core").SetIsPrimaryKey<import("drizzle-orm/pg-core").PgBigInt53Builder>, "always">, {
            name: string;
            tableName: string;
            dataType: "number int53";
            data: number;
            driverParam: string | number;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: "always";
            generated: undefined;
        }>;
        messageId: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").SetNotNull<import("drizzle-orm/pg-core").PgTextBuilder<[string, ...string[]]>>, {
            name: string;
            tableName: string;
            dataType: "string";
            data: string;
            driverParam: string;
            notNull: true;
            hasDefault: false;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: undefined;
            generated: undefined;
        }>;
        kind: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").SetNotNull<import("drizzle-orm/pg-core").PgTextBuilder<[string, ...string[]]>>, {
            name: string;
            tableName: string;
            dataType: "string";
            data: string;
            driverParam: string;
            notNull: true;
            hasDefault: false;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: undefined;
            generated: undefined;
        }>;
        name: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").SetNotNull<import("drizzle-orm/pg-core").PgTextBuilder<[string, ...string[]]>>, {
            name: string;
            tableName: string;
            dataType: "string";
            data: string;
            driverParam: string;
            notNull: true;
            hasDefault: false;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: undefined;
            generated: undefined;
        }>;
        payload: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").PgTextBuilder<[string, ...string[]]>, {
            name: string;
            tableName: string;
            dataType: "string";
            data: string;
            driverParam: string;
            notNull: false;
            hasDefault: false;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: undefined;
            generated: undefined;
        }>;
        options: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").SetNotNull<import("drizzle-orm/pg-core").PgTextBuilder<[string, ...string[]]>>, {
            name: string;
            tableName: string;
            dataType: "string";
            data: string;
            driverParam: string;
            notNull: true;
            hasDefault: false;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: undefined;
            generated: undefined;
        }>;
        attempts: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").SetHasDefault<import("drizzle-orm/pg-core").SetNotNull<import("drizzle-orm/pg-core").PgIntegerBuilder>>, {
            name: string;
            tableName: string;
            dataType: "number int32";
            data: number;
            driverParam: string | number;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: undefined;
            generated: undefined;
        }>;
        tried: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").SetHasDefault<import("drizzle-orm/pg-core").SetNotNull<import("drizzle-orm/pg-core").PgBooleanBuilder>>, {
            name: string;
            tableName: string;
            dataType: "boolean";
            data: boolean;
            driverParam: boolean;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: undefined;
            generated: undefined;
        }>;
        createdAt: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").SetHasDefault<import("drizzle-orm/pg-core").SetNotNull<import("drizzle-orm/pg-core").PgTimestampBuilder>>, {
            name: string;
            tableName: string;
            dataType: "object date";
            data: Date;
            driverParam: string;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: undefined;
            generated: undefined;
        }>;
        dueAt: import("drizzle-orm/pg-core").PgBuildColumn<string, import("drizzle-orm/pg-core").SetHasDefault<import("drizzle-orm/pg-core").SetNotNull<import("drizzle-orm/pg-core").PgTimestampBuilder>>, {
            name: string;
            tableName: string;
            dataType: "object date";
            data: Date;
            driverParam: string;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            identity: undefined;
            generated: undefined;
        }>;
    };
    dialect: 'pg';
    isAlias: false;
}>;

// external AnyRelations from 'drizzle-orm'

// external PgAsyncDatabase from 'drizzle-orm/pg-core/async'

// external PgQueryResultHKT from 'drizzle-orm/pg-core'

// external PgTransactionConfig from 'drizzle-orm/pg-core'

// external StandardSchemaV1 from '@standard-schema/spec'

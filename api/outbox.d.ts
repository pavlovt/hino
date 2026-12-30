// The public types of `hinojs/outbox`. Written by `pnpm api:update`: do not edit.

// export Outbox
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

// export OutboxKind
type OutboxKind = (typeof KINDS)[number];

// export OutboxMessage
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

// export OutboxOptions
interface OutboxOptions {
    database: Class<DatabaseService<any>>;
    table: OutboxTable;
    maxAttempts?: number;
}

// export OutboxTable
type OutboxTable = ReturnType<typeof outboxTable>;

// export SqliteOutboxOptions
interface SqliteOutboxOptions extends Pick<OutboxOptions, 'maxAttempts'> {
    database: Class<SqliteDatabaseService<any>>;
    table: SqliteOutboxTable;
}

// export SqliteOutboxTable
type SqliteOutboxTable = ReturnType<typeof sqliteOutboxTable>;

// export outbox
declare function outbox(options: OutboxOptions | SqliteOutboxOptions): Plugin;

// export outboxTable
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

// export sqliteOutboxTable
declare function sqliteOutboxTable(name?: string): sqlite.SQLiteTableWithColumns<{
    name: string;
    schema: undefined;
    columns: {
        id: sqlite.SQLiteColumn<{
            name: string;
            tableName: string;
            dataType: "number int53";
            data: number;
            driverParam: number;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: true;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
        messageId: sqlite.SQLiteColumn<{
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
            enumValues: [string, ...string[]];
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
        kind: sqlite.SQLiteColumn<{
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
            enumValues: [string, ...string[]];
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
        name: sqlite.SQLiteColumn<{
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
            enumValues: [string, ...string[]];
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
        payload: sqlite.SQLiteColumn<{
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
            enumValues: [string, ...string[]];
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
        options: sqlite.SQLiteColumn<{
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
            enumValues: [string, ...string[]];
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
        attempts: sqlite.SQLiteColumn<{
            name: string;
            tableName: string;
            dataType: "number int53";
            data: number;
            driverParam: number;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
        tried: sqlite.SQLiteColumn<{
            name: string;
            tableName: string;
            dataType: "boolean";
            data: boolean;
            driverParam: number;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
        createdAt: sqlite.SQLiteColumn<{
            name: string;
            tableName: string;
            dataType: "object date";
            data: Date;
            driverParam: number;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
        dueAt: sqlite.SQLiteColumn<{
            name: string;
            tableName: string;
            dataType: "object date";
            data: Date;
            driverParam: number;
            notNull: true;
            hasDefault: true;
            isPrimaryKey: false;
            isAutoincrement: false;
            hasRuntimeDefault: false;
            enumValues: undefined;
            baseColumn: never;
            identity: undefined;
            generated: undefined;
        }, {}>;
    };
    dialect: 'sqlite';
    isAlias: false;
}>;

// export testOutbox
declare function testOutbox(): ClassProvider<Outbox>;

// internal AddOptions
interface AddOptions extends QueueDefaults {
    delay?: number;
    id?: string;
}

// internal DatabaseService
interface DatabaseService<R extends AnyRelations> extends DatabaseServiceOf<Db<R>, TransactionOptions> {
}

// internal DatabaseService 2
interface DatabaseService<R extends AnyRelations> extends DatabaseServiceOf<Db<R>, TransactionOptions> {
    readonly root: Db<R>;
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

// internal Db 2
type Db<R extends AnyRelations> = SQLiteAsyncDatabase<'async', unknown, R>;

// internal EventType
declare class EventType<T = unknown> {
    readonly name: string;
    readonly __payload?: T;
    constructor(name: string);
}

// internal KINDS
declare const KINDS: readonly ['job', 'emit', 'broadcast'];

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

// internal TransactionOptions
type TransactionOptions = PgTransactionConfig & {
    retry?: number;
};

// internal TransactionOptions 2
interface TransactionOptions {
    retry?: number;
}

// external * from 'drizzle-orm/sqlite-core'

// external AnyRelations from 'drizzle-orm'

// external PgAsyncDatabase from 'drizzle-orm/pg-core/async'

// external PgQueryResultHKT from 'drizzle-orm/pg-core'

// external PgTransactionConfig from 'drizzle-orm/pg-core'

// external SQLiteAsyncDatabase from 'drizzle-orm/sqlite-core/async/db'

// external StandardSchemaV1 from '@standard-schema/spec'

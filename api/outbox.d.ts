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
    in(tx: object): Pick<Outbox, 'add' | 'emit' | 'broadcast'>;
    transaction<T, Tx = any>(work: (tx: Tx) => Promise<T>, options?: unknown): Promise<T>;
    messages(only?: {
        failed?: boolean;
    }): Promise<OutboxMessage[]>;
    retry(ids?: string | readonly string[]): Promise<number>;
    flush(): Promise<void>;
    _link(app: App, source: Source, maxAttempts: number | undefined): void;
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

// internal Dialect
interface Dialect {
    readonly name: 'PostgreSQL' | 'SQLite';
    readonly now: Sql;
    readonly soFar: Sql;
    readonly never: Sql;
    readonly no: Sql;
    readonly yes: Sql;
    int(value: number): Sql;
    whole(seconds: number): number;
    big(value: number): Sql;
    fromNow(seconds: Sql): Sql;
    seconds(value: number): Sql;
    wait(longest: number): Sql;
    readonly locked: Sql;
    among(ids: Sql, room: Sql): Sql;
    sent(rows: OutboxRow[]): Sql;
    ours(rows: OutboxRow[]): Sql;
    since(what: Sql): Sql;
    least(a: Sql, b: Sql): Sql;
    atLeast0(a: Sql): Sql;
    oneRow(select: Sql): Sql;
}

// internal EventType
declare class EventType<T = unknown> {
    readonly name: string;
    readonly __payload?: T;
    constructor(name: string);
}

// internal KINDS
declare const KINDS: readonly ['job', 'emit', 'broadcast'];

// internal Look
interface Look {
    kind: OutboxKind;
    taken: number[];
    room: number;
    half: number;
    claim: number;
}

// internal NewMessage
type NewMessage = Pick<OutboxRow, 'messageId' | 'kind' | 'name' | 'payload' | 'options'>;

// internal OutboxCounts
interface OutboxCounts {
    kind: string;
    waiting: number;
    age: number;
}

// internal OutboxRow
interface OutboxRow {
    id: number;
    messageId: string;
    kind: string;
    name: string;
    payload: string | null;
    options: string;
    attempts: number;
}

// internal OutboxStore
type OutboxStore = ReturnType<typeof outboxStore>;

// internal Prepare
type Prepare<T> = () => Promise<Prepared<T>>;

// internal Prepared
interface Prepared<T> {
    result: T;
    row?: NewMessage | undefined;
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

// internal Run
type Run = (statement: Sql) => Promise<Record<string, unknown>[]>;

// internal Source
interface Source {
    readonly name: string;
    readonly store: OutboxStore;
    readonly check: (() => Promise<string | undefined>) | undefined;
    write<T>(prepare: Prepare<T>, wake: () => void): Promise<T>;
    writeIn<T>(tx: object, prepare: Prepare<T>, kind: OutboxKind, expect: () => void): Promise<T>;
    transaction<T>(work: (tx: any) => Promise<T>, options: unknown, wake: (kind: OutboxKind) => void): Promise<T>;
    within(): Run | undefined;
    afterCommit(work: () => void): void;
    inTransaction(): boolean;
}

// internal Sql
declare class Sql {
    readonly parts: readonly string[];
    readonly values: readonly SqlValue[];
    constructor(parts: readonly string[], values?: readonly SqlValue[]);
    text(mark: (n: number) => string): string;
}

// internal SqlValue
type SqlValue = string | null;

// internal TableName
interface TableName {
    name: string;
    sql: Sql;
}

// internal TransactionOptions
type TransactionOptions = PgTransactionConfig & {
    retry?: number;
};

// internal TransactionOptions 2
interface TransactionOptions {
    retry?: number;
}

// internal outboxStore
declare function outboxStore(dialect: Dialect, { name, sql: table }: TableName, run: Run): {
    dialect: Dialect;
    claim({ kind, taken, room, half, claim }: Look): Promise<OutboxRow[]>;
    sent(rows: OutboxRow[]): Promise<void>;
    giveUp(row: OutboxRow, options: string): Promise<void>;
    failed(rows: OutboxRow[], longest: number): Promise<void>;
    keep(rows: OutboxRow[], claim: number): Promise<void>;
    waiting(seconds: number): Promise<{
        waiting: number;
        oldest: number;
    }>;
    counts(): Promise<OutboxCounts[]>;
    messages(failed: boolean | undefined, within?: Run): Promise<(OutboxRow & {
        givenUp: boolean;
    })[]>;
    retry(ids: readonly string[] | undefined, within?: Run): Promise<string[]>;
    insert(within: Run, rows: NewMessage[]): Promise<void>;
    transactionId(within: Run): Promise<string>;
    insertIn(within: Run, id: string, row: NewMessage): Promise<boolean>;
    unsafe(): Promise<string | undefined>;
    missing(): Promise<string | undefined>;
};

// external * from 'drizzle-orm/sqlite-core'

// external AnyRelations from 'drizzle-orm'

// external PgAsyncDatabase from 'drizzle-orm/pg-core/async'

// external PgQueryResultHKT from 'drizzle-orm/pg-core'

// external PgTransactionConfig from 'drizzle-orm/pg-core'

// external SQLiteAsyncDatabase from 'drizzle-orm/sqlite-core/async/db'

// external StandardSchemaV1 from '@standard-schema/spec'

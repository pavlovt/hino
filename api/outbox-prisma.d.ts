// The public types of `hinojs/outbox/prisma`. Written by `pnpm api:update`: do not edit.

// export ClientOptions
interface ClientOptions {
    table?: string;
    maxAttempts?: number;
}

// export GetProvider
type GetProvider = <T>(token: InjectionToken<T>) => T;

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

// export PrismaLike
interface PrismaLike<Tx extends PrismaTransaction> extends PrismaTransaction {
    $transaction<T>(work: (tx: Tx) => Promise<T>, options?: any): PromiseLike<T>;
}

// export PrismaOutboxOptions
interface PrismaOutboxOptions<Tx extends PrismaTransaction> extends ClientOptions {
    db: (get: GetProvider) => PrismaLike<Tx>;
}

// export PrismaTransaction
interface PrismaTransaction {
    $queryRawUnsafe(query: string, ...values: any[]): PromiseLike<unknown>;
}

// export prismaOutbox
declare function prismaOutbox<Tx extends PrismaTransaction>(options: PrismaOutboxOptions<Tx>): Plugin;

// export testOutbox
declare function testOutbox(): ClassProvider<Outbox>;

// internal AddOptions
interface AddOptions extends QueueDefaults {
    delay?: number;
    id?: string;
}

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

// external StandardSchemaV1 from '@standard-schema/spec'

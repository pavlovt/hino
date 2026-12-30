// The public types of `hinojs/drizzle`. Written by `pnpm api:update`: do not edit.

// export BatchOptions
interface BatchOptions<R extends AnyRelations, K extends Key<R>> {
    where?: Where<R, K>;
    orderBy?: ColumnOf<R, K> | OrderExpression<R, K>;
    direction?: 'asc' | 'desc';
    size?: number;
}

// export ColumnOf
type ColumnOf<R extends AnyRelations, K extends Key<R>> = keyof Row<R, K> & string;

// export ConstraintErrors
type ConstraintErrors = Record<string, string | ((error: unknown) => HttpException | Response)>;

// export DatabaseOptions
interface DatabaseOptions<R extends AnyRelations> {
    close?: (db: Db<R>) => unknown;
}

// export DatabaseService
interface DatabaseService<R extends AnyRelations> extends DatabaseServiceOf<Db<R>, TransactionOptions> {
}

// export Db
type Db<R extends AnyRelations> = PgAsyncDatabase<PgQueryResultHKT, R>;

// export IdOf
type IdOf<RowType, KeyColumns> = KeyColumns extends readonly (infer Column)[] ? {
    [P in Column & keyof RowType]: RowType[P];
} : KeyColumns extends keyof RowType ? RowType[KeyColumns] : never;

// export InvalidCursorError
declare class InvalidCursorError extends Error {
    name: string;
    constructor();
}

// export Key
type Key<R extends AnyRelations> = keyof R & string;

// export LazyPage
interface LazyPage<T> extends Omit<Page<T>, 'total'> {
    total: () => Promise<number>;
}

// export MemoryDatabaseOptions
interface MemoryDatabaseOptions {
    migrations?: string;
    logger?: boolean | Logger;
}

// export NewRow
type NewRow<R extends AnyRelations, K extends Key<R>> = InferInsertModel<TableOf<R, K>>;

// export NumberColumnOf
type NumberColumnOf<R extends AnyRelations, K extends Key<R>> = {
    [P in ColumnOf<R, K>]: Row<R, K>[P] extends number ? P : never;
}[ColumnOf<R, K>];

// export NumberedPage
interface NumberedPage<T> {
    items: T[];
    total: number;
    page: number;
    pages: number;
}

// export NumberedPageOptions
interface NumberedPageOptions<R extends AnyRelations, K extends Key<R>> {
    where?: Where<R, K>;
    orderBy?: ColumnOf<R, K>;
    direction?: 'asc' | 'desc';
    page?: number;
    limit: number;
}

// export OrderExpression
interface OrderExpression<R extends AnyRelations, K extends Key<R>> {
    expression: (table: TableOf<R, K>) => SQL | Column;
    type: 'text' | 'integer' | 'bigint' | 'numeric' | 'real' | 'double precision' | 'boolean' | 'date' | 'timestamp' | 'timestamptz' | 'uuid';
}

// export Page
interface Page<T> {
    items: T[];
    nextCursor: string | null;
    total?: number;
}

// export PageOptions
interface PageOptions<R extends AnyRelations, K extends Key<R>> {
    where?: Where<R, K>;
    orderBy?: ColumnOf<R, K> | OrderExpression<R, K>;
    direction?: 'asc' | 'desc';
    limit: number;
    cursor?: string | undefined;
    total?: boolean;
    secret?: string | undefined;
}

// export QueryLoggerOptions
interface QueryLoggerOptions {
    params?: boolean;
}

// export ReadOptions
interface ReadOptions {
    lock?: LockStrength;
}

// export Row
type Row<R extends AnyRelations, K extends Key<R>> = InferSelectModel<TableOf<R, K>>;

// export StaleRowError
declare class StaleRowError extends Error {
    name: string;
    constructor(table: string);
}

// export TableOf
type TableOf<R extends AnyRelations, K extends Key<R>> = Extract<R[K]['table'], Table>;

// export TableRepository
interface TableRepository<R extends AnyRelations, K extends Key<R>, KeyColumns, Version = never> extends RepositoryOf<Db<R>, R, K, KeyColumns, Version, TransactionOptions, ReadOptions> {
}

// export TestDatabaseOptions
type TestDatabaseOptions = MemoryDatabaseOptions;

// export TransactionOptions
type TransactionOptions = PgTransactionConfig & {
    retry?: number;
};

// export databaseErrors
declare function databaseErrors(constraints?: ConstraintErrors): ErrorMapper;

// export defineDatabase
declare function defineDatabase<R extends AnyRelations>(relations: R, connect: () => Db<R>, options?: DatabaseOptions<R>): {
    Database: Class<DatabaseService<R>>;
    Repository: <K extends Key<R>, const KeyColumns extends ColumnOf<R, K> | readonly ColumnOf<R, K>[] = Extract<'id', ColumnOf<R, K>>, const Version extends NumberColumnOf<R, K> = never>(name: K, options?: {
        key?: KeyColumns;
        version?: Version;
    }) => abstract new () => TableRepository<R, K, KeyColumns, Version>;
};

// export memoryDatabase
declare function memoryDatabase<R extends AnyRelations>(Database: Class<DatabaseService<R>>, options?: MemoryDatabaseOptions): Promise<ClassProvider<DatabaseService<R>>>;

// export queryLogger
declare function queryLogger(options?: QueryLoggerOptions): {
    logQuery(query: string, params: unknown[]): void;
};

// export testDatabase
declare const testDatabase: typeof memoryDatabase;

// internal DatabaseServiceOf
interface DatabaseServiceOf<Db, TransactionOptions> extends HealthIndicator, OnApplicationShutdown {
    readonly db: Db;
    readonly root: Db;
    readonly inTransaction: boolean;
    transaction<T>(fn: (tx: Db) => Promise<T>, config?: TransactionOptions): Promise<T>;
    afterCommit(fn: () => unknown): void;
}

// internal DbWith
type DbWith<R extends AnyRelations> = {
    query: {
        [K in keyof R]: {
            findMany: any;
            findFirst: any;
        };
    };
};

// internal FirstConfig
type FirstConfig<R extends AnyRelations, K extends Key<R>> = NonNullable<Parameters<Query<R, K>['findFirst']>[0]>;

// internal Patch
type Patch<R extends AnyRelations, K extends Key<R>> = {
    [P in keyof NewRow<R, K>]?: NewRow<R, K>[P] | SQL;
};

// internal Query
type Query<R extends AnyRelations, K extends Key<R>> = PgAsyncDatabase<PgQueryResultHKT, R>['query'][K];

// internal RepositoryOf
interface RepositoryOf<Db extends DbWith<R>, R extends AnyRelations, K extends Key<R>, KeyColumns, Version, TransactionOptions, ReadOptions> {
    readonly db: Db;
    readonly table: TableOf<R, K>;
    readonly query: Db['query'][K];
    findMany: Db['query'][K]['findMany'];
    findFirst: Db['query'][K]['findFirst'];
    findOrThrow<C extends FirstConfig<R, K>>(config?: FirstConfig<R, K> extends C ? C : FirstConfig<R, K>): Promise<BuildQueryResult<R, R[K], C>>;
    findById(id: IdOf<Row<R, K>, KeyColumns>, options?: ReadOptions): Promise<Row<R, K> | undefined>;
    getById(id: IdOf<Row<R, K>, KeyColumns>, options?: ReadOptions): Promise<Row<R, K>>;
    count(where?: Where<R, K>): Promise<number>;
    exists(where?: Where<R, K>): Promise<boolean>;
    insert(values: NewRow<R, K>): Promise<Row<R, K>>;
    insertMany(values: NewRow<R, K>[]): Promise<Row<R, K>[]>;
    update(id: IdOf<Row<R, K>, KeyColumns>, patch: Patch<R, K>, ...options: [Version] extends [never] ? [] : [options?: {
        version?: number;
    }]): Promise<Row<R, K> | undefined>;
    updateMany(where: NonNullable<Where<R, K>>, patch: Patch<R, K>): Promise<number>;
    upsert(values: NewRow<R, K>, options?: {
        target?: ColumnOf<R, K> | ColumnOf<R, K>[];
        set?: Partial<NewRow<R, K>>;
    }): Promise<Row<R, K>>;
    delete(id: IdOf<Row<R, K>, KeyColumns>): Promise<Row<R, K> | undefined>;
    deleteMany(where: NonNullable<Where<R, K>>): Promise<number>;
    paginate(options: Omit<PageOptions<R, K>, 'total'> & {
        total: 'lazy';
    }): Promise<LazyPage<Row<R, K>>>;
    paginate(options: PageOptions<R, K>): Promise<Page<Row<R, K>>>;
    paginateByOffset(options: NumberedPageOptions<R, K>): Promise<NumberedPage<Row<R, K>>>;
    batches(options?: BatchOptions<R, K>): AsyncGenerator<Row<R, K>[], void, undefined>;
    transaction<T>(fn: () => Promise<T>, config?: TransactionOptions): Promise<T>;
    afterCommit(fn: () => unknown): void;
}

// internal Where
type Where<R extends AnyRelations, K extends Key<R>> = FirstConfig<R, K>['where'];

// external AnyRelations from 'drizzle-orm'

// external BuildQueryResult from 'drizzle-orm'

// external Column from 'drizzle-orm'

// external InferInsertModel from 'drizzle-orm'

// external InferSelectModel from 'drizzle-orm'

// external LockStrength from 'drizzle-orm/pg-core'

// external Logger from 'drizzle-orm'

// external PgAsyncDatabase from 'drizzle-orm/pg-core/async'

// external PgQueryResultHKT from 'drizzle-orm/pg-core'

// external PgTransactionConfig from 'drizzle-orm/pg-core'

// external SQL from 'drizzle-orm'

// external Table from 'drizzle-orm'

// The public types of `hinojs/drizzle/node-sqlite`. Written by `pnpm api:update`: do not edit.

// export MemoryDatabaseOptions
interface MemoryDatabaseOptions {
    migrations?: string;
    logger?: boolean | Logger;
}

// export NodeSqliteDatabase
type NodeSqliteDatabase<R extends AnyRelations> = SQLiteAsyncDatabase<'async', NodeSqliteResult, R> & {
    readonly $client: DatabaseSync;
};

// export NodeSqliteOptions
interface NodeSqliteOptions<R extends AnyRelations> {
    path?: string;
    relations: R;
    logger?: boolean | Logger;
    wal?: boolean;
}

// export NodeSqliteResult
interface NodeSqliteResult {
    changes: number;
    lastInsertRowid: number | bigint;
}

// export memoryDatabase
declare function memoryDatabase<R extends AnyRelations>(Database: Class<DatabaseService<R>>, options?: MemoryDatabaseOptions): Promise<ClassProvider<DatabaseService<R>>>;

// export nodeSqlite
declare function nodeSqlite<R extends AnyRelations>(options: NodeSqliteOptions<R>): NodeSqliteDatabase<R>;

// internal DatabaseService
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
type Db<R extends AnyRelations> = SQLiteAsyncDatabase<'async', unknown, R>;

// internal TransactionOptions
interface TransactionOptions {
    retry?: number;
}

// external AnyRelations from 'drizzle-orm'

// external DatabaseSync from 'node:sqlite'

// external Logger from 'drizzle-orm'

// external SQLiteAsyncDatabase from 'drizzle-orm/sqlite-core/async/db'

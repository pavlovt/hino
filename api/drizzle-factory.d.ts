// The public types of `hinojs/drizzle/factory`. Written by `pnpm api:update`: do not edit.

// export Connection
interface Connection {
    insert(table: never): unknown;
    select(): unknown;
}

// export Factory
interface Factory<T extends Table> {
    make(overrides?: Partial<InferInsertModel<T>>): InferInsertModel<T>;
    create(db: Connection, overrides?: Partial<InferInsertModel<T>>): Promise<InferSelectModel<T>>;
}

// export Match
type Match<T extends Table> = {
    [K in keyof InferSelectModel<T>]?: InferSelectModel<T>[K];
};

// export assertNoRow
declare function assertNoRow<T extends Table>(db: Connection, table: T, match: Match<T>): Promise<void>;

// export assertRow
declare function assertRow<T extends Table>(db: Connection, table: T, match: Match<T>): Promise<InferSelectModel<T>>;

// export factory
declare function factory<T extends Table, const D extends InferInsertModel<T>>(table: T, defaults: (n: number) => D & Record<Exclude<keyof D, keyof InferInsertModel<T>>, never>): Factory<T>;

// external InferInsertModel from 'drizzle-orm'

// external InferSelectModel from 'drizzle-orm'

// external Table from 'drizzle-orm'

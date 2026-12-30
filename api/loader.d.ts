// The public types of `hinojs/loader`. Written by `pnpm api:update`: do not edit.

// export Loader
declare abstract class Loader<K, V> {
    protected maxBatch: number;
    constructor();
    protected abstract load(keys: readonly K[]): Promise<ReadonlyMap<K, V | Error>> | ReadonlyMap<K, V | Error>;
    get(key: K): Promise<V | undefined>;
    getMany(keys: readonly K[]): Promise<Array<V | undefined>>;
    clear(key?: K): void;
}

// export LoaderOptions
interface LoaderOptions<K> {
    key?: (key: K) => string | number | bigint;
    maxBatch?: number;
    name?: string;
}

// export defineLoader
declare function defineLoader<K, V>(load: (keys: readonly K[]) => Promise<ReadonlyMap<K, V | Error>> | ReadonlyMap<K, V | Error>, options?: LoaderOptions<K>): Class<Loader<K, V>>;

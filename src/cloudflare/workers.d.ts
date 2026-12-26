// The little that Hino uses of the module that only workerd has. It is not in the package: there the
// import is resolved by the types that `wrangler types` writes.
declare module 'cloudflare:workers' {
  export abstract class DurableObject<Env = unknown> {
    protected ctx: {
      readonly storage: {
        readonly kv: {
          get(key: string): unknown
          put(key: string, value: unknown): void
          delete(key: string): boolean
        }
        getAlarm(): Promise<number | null>
        setAlarm(time: number): Promise<void>
        deleteAll(): Promise<void>
      }
      waitUntil(promise: Promise<unknown>): void
      blockConcurrencyWhile<T>(work: () => Promise<T>): Promise<T>
    }
    protected env: Env
    constructor(ctx: object, env: Env)
  }
}

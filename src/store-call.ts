/**
 * How long a store may take to answer. A client that waits for a server that is down would
 * otherwise hold the caller until the server is back.
 */
export const STORE_WAIT = 1_000

/** @internal What a store answers, or an error when it takes longer than `ms`. */
export async function answerOf<T>(answer: T | PromiseLike<T>, ms = STORE_WAIT): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      answer,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`The store did not answer in ${ms} ms`)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** @internal The one command of a Redis client that the stores use. An ioredis instance fits. */
export interface RedisScripts {
  eval(script: string, keys: number, ...keysAndArguments: Array<string | number>): Promise<unknown>
}

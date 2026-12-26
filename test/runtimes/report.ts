/** One line for each check, and exit code 1 when one of them fails. */
export async function check(name: string, run: () => unknown): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const slow = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('not done after 20 seconds')), 20_000)
    })
    await Promise.race([run(), slow])
    console.log(`ok   ${name}`)
  } catch (error) {
    process.exitCode = 1
    console.log(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timer)
  }
}

export function equal(actual: unknown, expected: unknown, what = 'value'): void {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)]
  if (a !== e) throw new Error(`${what} is ${a}, not ${e}`)
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

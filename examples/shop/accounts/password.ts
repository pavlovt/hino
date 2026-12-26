import { randomBytes, type ScryptOptions, scrypt, timingSafeEqual } from 'node:crypto'

// The cost that OWASP names for scrypt with 32 MiB. It runs in Node's thread pool, not in the event loop.
const cost: ScryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, cost, (error, key) => (error ? reject(error) : resolve(key))),
  )

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`
}

const nobody = `${'0'.repeat(32)}:${'0'.repeat(64)}`

/** Takes as long without a hash as with one, so the time does not tell which emails have an account. */
export async function checkPassword(password: string, hash: string | undefined): Promise<boolean> {
  const [salt = '', key = ''] = (hash ?? nobody).split(':')
  const same = timingSafeEqual(await derive(password, Buffer.from(salt, 'hex')), Buffer.from(key, 'hex'))
  return same && hash !== undefined
}

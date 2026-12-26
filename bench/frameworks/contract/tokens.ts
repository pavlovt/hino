import { SignJWT } from 'jose'

/** What the measured process gets as JWT_SECRET. Nothing is protected by it. */
export const SECRET = 'a secret of the benchmark and of nothing else'

const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
/** A token of the algorithm "none", which anybody can write. */
export const unsigned = (customer: number) => ({
  authorization: `Bearer ${base64({ alg: 'none', typ: 'JWT' })}.${base64({ sub: String(customer), exp: 4102444800 })}.`,
})

/** The header of a customer. */
export async function bearer(customer: number, { secret = SECRET, seconds = 24 * 3600 } = {}) {
  const token = await new SignJWT({ sub: String(customer) })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .sign(new TextEncoder().encode(secret))
  return { authorization: `Bearer ${token}` }
}

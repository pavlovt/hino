// The check of a token, the same in every variant. A variant brings only its own kind of guard.
import { jwtVerify } from 'jose'

export interface Caller {
  /** The id of a customer. */
  sub: string
  exp: number
}

// Imported once: from the bytes, jose would do it again for every request.
const key = await crypto.subtle.importKey(
  'raw',
  new TextEncoder().encode(process.env.JWT_SECRET ?? ''),
  { name: 'HMAC', hash: 'SHA-256' },
  false,
  ['verify'],
)

/** The caller of an `Authorization` header, or `null`: none, a wrong or an expired token. */
export async function callerOf(authorization: string | undefined): Promise<Caller | null> {
  const token = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1]
  if (!token) return null
  try {
    const { payload } = await jwtVerify<Caller>(token, key, {
      algorithms: ['HS256'],
      requiredClaims: ['sub', 'exp'],
    })
    return payload
  } catch {
    return null
  }
}

/** What `GET /me` answers. */
export const me = ({ sub }: Caller) => ({ id: Number(sub) })

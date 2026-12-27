import { sessionKey } from 'hinojs/better-auth'
import type { AuthInstance } from './auth.js'

/** `{ user, session }` of the caller. The guard `SignedIn` reads it, a handler gets it with `Session.get(c)`. */
export const Session = sessionKey<AuthInstance>()

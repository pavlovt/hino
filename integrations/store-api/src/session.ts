import { betterAuthToken, sessionKey } from 'hinojs/better-auth'
import type { AuthInstance } from './auth.js'

/** `{ user, session }` of the caller. */
export const Session = sessionKey<AuthInstance>()
/** The instance, for a service that calls `auth.api.*`. */
export const BetterAuth = betterAuthToken<AuthInstance>()

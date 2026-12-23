// The two names that the application's code uses of better-auth, with the types of this
// application's instance. The plugin itself is listed in app.ts.
import { betterAuthToken, sessionKey } from 'hinojs/better-auth'
import type { AuthInstance } from './auth.js'

/**
 * `{ user, session }`, with the fields that better-auth's plugins add, such as `user.role`.
 * The guard `SignedIn` reads it, and a handler gets it with `Session.get(c)`.
 */
export const Session = sessionKey<AuthInstance>()

/** The instance, for a service that calls better-auth's own endpoints: `inject(BetterAuth).api`. */
export const BetterAuth = betterAuthToken<AuthInstance>()

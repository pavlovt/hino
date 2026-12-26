// Who the caller is, and what they may do. The one place to read when you ask "who can ...?".
import { callerKey, definePermissions } from 'hinojs/auth'

/** What a token says. The role is as old as the token, one hour at most. */
export type Claims = { sub: string; role: 'customer' | 'admin'; exp: number }
export const Caller = callerKey<Claims>()

type Can = {
  product: { actions: 'manage' }
  order: { actions: 'place' | 'read' | 'pay' | 'cancel'; subject: { userId: string } }
}
export type OrderAction = Can['order']['actions']
export const { Permission, Access, decide } = definePermissions<Can>()

/**
 * What is allowed, by name. Nobody else gets anything: a new resource or action in `Can` does not
 * compile until it has its line here.
 */
export const permits = (caller: Claims) =>
  decide((need) => {
    const admin = caller.role === 'admin'
    switch (need.resource) {
      case 'product':
        switch (need.action) {
          case 'manage':
            return admin
        }
        break
      case 'order': {
        // Without a subject the question is about some order: whoever is signed in may have one.
        const own = need.subject === undefined || need.subject.userId === caller.sub
        switch (need.action) {
          case 'place':
          case 'pay': // the staff pays for nobody
            return own
          case 'read':
          case 'cancel':
            return own || admin
        }
      }
    }
    return need satisfies never
  })

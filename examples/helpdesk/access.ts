// Who the caller is, and what they may do. One rule for the pages, the JSON API, the socket, the
// feed and the tools of an AI agent.
import { callerKey, definePermissions } from 'hinojs/auth'

export interface User {
  id: string
  name: string
  role: 'customer' | 'staff'
  /** The session, and where it is used: a cookie of a browser, or a token that an agent has. */
  sessionId: string
  kind: 'browser' | 'agent'
}
export const Caller = callerKey<User>()

type Can = {
  ticket: { actions: 'open' | 'read' | 'comment' | 'close'; subject: { userId: string } }
  feed: { actions: 'watch' }
  token: { actions: 'manage' }
}
export type TicketAction = Can['ticket']['actions']
export const { Permission, Access, decide } = definePermissions<Can>()

/**
 * What is allowed, by name. Nobody else gets anything: a new resource or action in `Can` does not
 * compile until it has its line here.
 */
export const permits = (user: User) =>
  decide((need) => {
    const staff = user.role === 'staff'
    switch (need.resource) {
      case 'ticket':
        switch (need.action) {
          case 'open':
          case 'read':
          case 'comment':
          case 'close':
            // Without a subject the question is about some ticket: whoever is signed in may have one.
            return staff || need.subject === undefined || need.subject.userId === user.id
        }
        break
      case 'feed':
        switch (need.action) {
          case 'watch':
            return staff
        }
        break
      case 'token':
        switch (need.action) {
          // An agent makes no tokens, or it could go on after its own has ended.
          case 'manage':
            return user.kind === 'browser'
        }
    }
    return need satisfies never
  })

import { createHash, randomBytes } from 'node:crypto'
import { Injectable, inject } from 'hinojs'
import { Sockets } from 'hinojs/ws'
import type { User } from '../access.js'
import { Repository } from '../database.js'
import { AccountService } from './accounts.service.js'
import { checkPassword } from './password.js'

const DAY = 86_400_000
export const DAYS = { browser: 7, agent: 30 }

/** The token itself is with the browser or the agent, and nowhere here. */
const hash = (token: string) => createHash('sha256').update(token).digest('hex')

@Injectable()
export class SessionService extends Repository('sessions') {
  private accounts = inject(AccountService)
  private sockets = inject(Sockets)

  /** The id of the user, or `undefined` for a wrong password and for an unknown email alike. */
  async check(email: string, password: string): Promise<string | undefined> {
    const user = await this.accounts.findFirst({ where: { email } })
    return (await checkPassword(password, user?.passwordHash)) ? user?.id : undefined
  }

  async start(userId: string, kind: User['kind']): Promise<string> {
    const token = randomBytes(32).toString('base64url')
    const expiresAt = new Date(Date.now() + DAYS[kind] * DAY)
    await this.insert({ id: hash(token), userId, kind, expiresAt })
    return token
  }

  /** Read for each request, so a role that is taken away counts at once. */
  async userOf(token: string | undefined, kind: User['kind']): Promise<User | null> {
    const user = token ? await this.userNow(hash(token)) : null
    // With the kind: the cookie of a browser is no token for the API, and the other way round.
    return user?.kind === kind ? user : null
  }

  /**
   * Who has the session, and with which role, at this moment. For a stream that is open for hours: the
   * caller of its request, `Caller.get(c)`, is who it was when it began.
   */
  async userNow(sessionId: string): Promise<User | null> {
    const session = await this.findFirst({
      where: { id: sessionId, expiresAt: { gt: new Date() } },
      with: { user: true },
    })
    if (!session) return null
    const { id, name, role } = session.user
    return { id, name, role, kind: session.kind, sessionId }
  }

  // The guards of an open socket do not run again. So whatever ends a session or takes a right away goes
  // through these three, which close the sockets on every instance.

  async end(sessionId: string) {
    await this.delete(sessionId)
    await this.sockets.disconnect(sessionId)
  }

  async endAgents(userId: string) {
    const open = await this.findMany({ columns: { id: true }, where: { userId, kind: 'agent' } })
    for (const { id } of open) await this.end(id)
  }

  /** The person stays signed in. A page that is allowed to connects again. */
  async changeRole(userId: string, role: User['role']) {
    await this.accounts.update(userId, { role })
    const open = await this.findMany({ columns: { id: true }, where: { userId } })
    for (const { id } of open) await this.sockets.disconnect(id)
  }

  dropExpired() {
    return this.deleteMany({ expiresAt: { lt: new Date() } })
  }
}

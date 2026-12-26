import { Injectable, inject, UnauthorizedException } from 'hinojs'
import { sign } from 'hono/jwt'
import type { Claims } from '../access.js'
import { Env } from '../config.js'
import { Repository } from '../database.js'
import { checkPassword, hashPassword } from './password.js'

const HOUR = 3600

@Injectable()
export class AccountService extends Repository('users') {
  private env = inject(Env)

  async register(email: string, password: string, role: Claims['role'] = 'customer') {
    return this.insert({ email, passwordHash: await hashPassword(password), role })
  }

  async signIn(email: string, password: string) {
    const user = await this.findFirst({ where: { email } })
    // One answer for both, so that it does not say which of the two was wrong.
    if (!(await checkPassword(password, user?.passwordHash)) || !user) {
      throw new UnauthorizedException('Wrong email or password')
    }
    return this.tokenFor(user)
  }

  tokenFor(user: { id: string; role: Claims['role'] }) {
    const claims: Claims = { sub: user.id, role: user.role, exp: Math.floor(Date.now() / 1000) + HOUR }
    return sign(claims, this.env.JWT_SECRET, 'HS256')
  }
}

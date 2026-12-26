import { Injectable } from 'hinojs'
import { Repository } from '../database.js'
import { hashPassword } from './password.js'

@Injectable()
export class AccountService extends Repository('users') {
  async add(user: { email: string; name: string; role: 'customer' | 'staff' }, password: string) {
    return this.insert({
      ...user,
      email: user.email.toLowerCase(),
      passwordHash: await hashPassword(password),
    })
  }
}

import { computed, Injectable } from '@angular/core'
import { injectClient, query } from 'torioki/angular'
import { api, calls } from './api'

/** Who is signed in: one for the app in a browser, and one for each request on the server. */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly client = injectClient(api)
  readonly me = query(api, () => calls.account.me.request())
  readonly user = computed(() => this.me.current?.user)

  /** better-auth sets the cookie in its answer. Nothing that was loaded for somebody else stays. */
  async enter(kind: 'sign-in' | 'sign-up', values: Record<string, FormDataEntryValue>) {
    await this.client.post(`/api/auth/${kind}/email`, values, { invalidates: ['/'] })
  }

  /** The page that is open loads nothing again: it has to be left, and then `forget()` drops its data. */
  async leave() {
    await this.client.post('/api/auth/sign-out', {}, { invalidates: ['/api/me'] })
  }

  forget() {
    return this.client.invalidate()
  }
}

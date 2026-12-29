import { computed, inject, Injectable } from '@angular/core'
import { Router } from '@angular/router'
import { injectClient, query } from 'torioki/angular'
import { api, calls } from './api'

/** Who is signed in: one for the app in a browser, and one for each request on the server. */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly client = injectClient(api)
  private readonly router = inject(Router)
  readonly me = query(api, () => calls.account.me.request())
  readonly user = computed(() => this.me.current?.user)

  /** better-auth sets the cookie in its answer. Nothing that was loaded for somebody else stays. */
  async enter(kind: 'sign-in' | 'sign-up', values: Record<string, FormDataEntryValue>) {
    await this.client.post(`/api/auth/${kind}/email`, values, { invalidates: false })
    await this.client.invalidate()
  }

  async leave() {
    await this.client.post('/api/auth/sign-out', {}, { invalidates: false })
    await this.ended()
  }

  /** Leads to the sign-in page. The page that is open is left first, or it would ask for its data in vain. */
  async ended() {
    await this.client.invalidate('/api/me')
    await this.router.navigateByUrl('/sign-in')
    await this.client.invalidate()
  }
}

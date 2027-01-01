import { computed, inject, Injectable } from '@angular/core'
import { Router } from '@angular/router'
import { injectClient, query } from 'getby.js/angular'
import { api, calls } from './api'

/** Who is signed in: one for the app in a browser, and one for each request on the server. */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly client = injectClient(api)
  private readonly router = inject(Router)
  /** The user whose answers are kept, by the last page. `undefined`: nothing is kept yet, or nothing any more. */
  private whose: string | null | undefined
  // Kept only so that a guard and its page ask once: another tab may sign somebody else in.
  readonly me = query(api, () => calls.account.me.request(), { staleTime: 1000 })
  readonly user = computed(() => this.me.current?.user)

  /**
   * Who is signed in, for a page that is opened. When that is somebody else than for the page before, nothing stays of
   * what was loaded for them. `undefined` when it is not known.
   */
  async visitor() {
    const { me } = this
    // For the first page it has just come: with the page of the server, or after a sign-in or a sign-out.
    const isNew = this.whose === undefined && me.current && !me.loading && !me.error
    const answer = isNew ? me.current : await me.load()
    if (me.error || !answer) return undefined
    const id = answer.user?.id ?? null
    const changed = this.whose !== undefined && this.whose !== id
    this.whose = id
    // Not waited for: the page that is left asks again too, in vain.
    if (changed) void this.client.invalidate()
    return answer
  }

  /** better-auth sets the cookie in its answer. Nothing that was loaded for somebody else stays. */
  async enter(kind: 'sign-in' | 'sign-up', values: Record<string, FormDataEntryValue>) {
    await this.client.post(`/api/auth/${kind}/email`, values, { invalidates: false })
    this.whose = undefined
    await this.client.invalidate()
  }

  async leave() {
    await this.client.post('/api/auth/sign-out', {}, { invalidates: false })
    await this.ended()
  }

  /** Leads to the sign-in page. The page that is open is left first, or it would ask for its data in vain. */
  async ended() {
    this.whose = undefined
    await this.client.invalidate('/api/me')
    await this.router.navigateByUrl('/sign-in')
    await this.client.invalidate()
  }
}

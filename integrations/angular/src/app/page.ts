// What the pages have in common.
import { Component, computed, effect, inject, input } from '@angular/core'
import { Title } from '@angular/platform-browser'
import { injectClient } from 'getby.js/angular'
import { followChanges } from 'getby.js/browser'
import { changesOf, ClientError } from 'tracker-api/client'
import { api } from './api'
import { Session } from './session'

/** The title of the page, which follows what it shows. */
export function pageTitle(text: () => string | undefined) {
  const title = inject(Title)
  effect(() => {
    const own = text()
    title.setTitle(own ? `${own} · Tracker` : 'Tracker')
  })
}

/** The status with which the API refused a call. 400 is an id in the URL that is none. */
const statusOf = (error: unknown) =>
  error instanceof ClientError ? (error.status === 400 ? 404 : error.status) : undefined

/**
 * The status to show in place of the page, by the queries that it shows. A page that is open goes only when the
 * API refuses it: what it shows is gone, or is not this visitor's any more. Any other failure to load it again
 * passes, so the page stays, with what is typed into it, and the next change loads it again.
 */
export function failureOf(...queries: { current: unknown; error: unknown }[]) {
  const session = inject(Session)
  const failure = computed(() => {
    for (const { current, error } of queries) {
      if (!error) continue
      const status = statusOf(error) ?? 500
      if ([401, 403, 404].includes(status) || current === undefined) return status
    }
    return undefined
  })
  effect(() => {
    if (failure() === 401) void session.ended()
  })
  return failure
}

/** While the page is open, it follows what others do in the project. `undefined` stops it. */
export function follow(projectId: () => string | undefined) {
  const client = injectClient(api)
  // Computed, so that a task that is loaded again does not connect again.
  const id = computed(projectId)
  effect((onCleanup) => {
    const project = id()
    if (project) onCleanup(followChanges(client, ...changesOf(project)))
  })
}

/**
 * In place of a page that cannot be shown. Both ways out load a page from the server: the router does nothing
 * for a link to the address that failed.
 */
@Component({
  selector: 'app-failure',
  template: `
    @if (failed() === 404) {
      <h1>Not found</h1>
      <p>There is no such page, or it belongs to a project that you are not a member of.</p>
    } @else {
      <h1>Something went wrong</h1>
      <p>Try again in a moment.</p>
      <p><button type="button" (click)="again()">Try again</button></p>
    }
    <a href="/projects">Your projects</a>
  `,
})
export class Failure {
  readonly failed = input<number>()

  protected again() {
    location.reload()
  }
}

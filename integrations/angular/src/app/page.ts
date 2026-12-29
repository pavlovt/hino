// What the pages have in common.
import { isPlatformBrowser } from '@angular/common'
import { Component, computed, effect, inject, input, PLATFORM_ID } from '@angular/core'
import { Title } from '@angular/platform-browser'
import { RouterLink } from '@angular/router'
import { injectClient } from 'torioki/angular'
import { watchProject } from 'tracker-api/client'
import { api, SHOWN } from './api'

/** The title of the page, which follows what it shows. */
export function pageTitle(text: () => string | undefined) {
  const title = inject(Title)
  effect(() => {
    const own = text()
    title.setTitle(own ? `${own} · Tracker` : 'Tracker')
  })
}

/**
 * While the page is open, it follows what others do in the project. `undefined` stops it, for a page
 * that is about to delete what it shows.
 */
export function follow(projectId: () => string | undefined) {
  if (!isPlatformBrowser(inject(PLATFORM_ID))) return
  const client = injectClient(api)
  // Computed, so that a task that is loaded again does not connect again.
  const id = computed(projectId)
  effect((onCleanup) => {
    const project = id()
    if (project) onCleanup(watchProject(project, () => void client.invalidate(SHOWN)))
  })
}

/** In place of a page that cannot be shown. */
@Component({
  selector: 'app-failure',
  imports: [RouterLink],
  template: `
    @if (failed() === 404) {
      <h1>Not found</h1>
      <p>There is no such page, or it belongs to a project that you are not a member of.</p>
    } @else {
      <h1>Something went wrong</h1>
      <p>Try again in a moment.</p>
    }
    <a routerLink="/projects">Your projects</a>
  `,
})
export class Failure {
  readonly failed = input<number>()
}

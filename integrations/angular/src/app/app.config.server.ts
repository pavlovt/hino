import { type ApplicationConfig, mergeApplicationConfig } from '@angular/core'
import { provideServerRendering, RenderMode, withRoutes } from '@angular/ssr'
import { provideTorioki } from 'torioki/angular'
import { tracker } from 'tracker-api'
import { api } from './api'
import { appConfig } from './app.config'

// Every page is rendered for the one who asks, so no cache on the way may keep it.
const headers = { 'cache-control': 'private, no-store' }

export const serverConfig: ApplicationConfig = mergeApplicationConfig(appConfig, {
  providers: [
    provideServerRendering(withRoutes([{ path: '**', renderMode: RenderMode.Server, headers }])),
    // Each request has a client of its own, with the visitor's cookie. Its calls go straight to Hino in
    // this process, without a network request.
    provideTorioki({ client: api, server: { fetch: async (request) => (await tracker()).fetch(request) } }),
  ],
})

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
    provideTorioki({
      client: api,
      // Each request has a client of its own, with the visitor's cookie. Its calls go straight to Hino in this
      // process, without a network request. A session that the API renews meanwhile goes to the visitor with the page.
      server: {
        fetch: async (request) => {
          const answer = await (await tracker()).fetch(request)
          // 400 is an id in the URL that is none, so there is no such page.
          return answer.status === 400 ? new Response(answer.body, { status: 404, headers: answer.headers }) : answer
        },
      },
      // A page whose query was refused has that status, such as 404.
      status: true,
    }),
  ],
})

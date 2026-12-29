import { type ApplicationConfig, type Injector, mergeApplicationConfig, REQUEST, RESPONSE_INIT } from '@angular/core'
import { provideServerRendering, RenderMode, withRoutes } from '@angular/ssr'
import { provideTorioki } from 'torioki/angular'
import { tracker } from 'tracker-api'
import { api } from './api'
import { appConfig } from './app.config'

// Every page is rendered for the one who asks, so no cache on the way may keep it.
const headers = { 'cache-control': 'private, no-store' }

/**
 * Asks the API for the page of one visitor, whose request and answer `platform` has. better-auth renews a
 * session once a day, with a new cookie in the answer to whichever request comes first. That can be a call from
 * here, and without its cookie a person who comes back every day is signed out after a week.
 */
const fetchFor = (platform: Injector) => async (request: Request) => {
  const answer = await (await tracker()).fetch(request)
  const cookies = answer.headers.getSetCookie()
  // Both are missing while `ng build` looks for the routes.
  const init = platform.get(RESPONSE_INIT, null)
  const own = platform.get(REQUEST, null)?.headers.get('cookie')
  // Not for a call with the cookie of another account: its session is not this visitor's.
  if (init && own && request.headers.get('cookie') === own && cookies.length > 0) {
    const all = new Headers(init.headers)
    for (const cookie of cookies) all.append('set-cookie', cookie)
    init.headers = all
  }
  return answer
}

export const serverConfig = (platform: Injector): ApplicationConfig =>
  mergeApplicationConfig(appConfig, {
    providers: [
      provideServerRendering(withRoutes([{ path: '**', renderMode: RenderMode.Server, headers }])),
      // Each request has a client of its own, with the visitor's cookie. Its calls go straight to Hino in
      // this process, without a network request.
      provideTorioki({ client: api, server: { fetch: fetchFor(platform) } }),
    ],
  })

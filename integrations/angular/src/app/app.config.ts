import type { ApplicationConfig } from '@angular/core'
import { provideClientHydration, withEventReplay } from '@angular/platform-browser'
import { provideRouter, withComponentInputBinding } from '@angular/router'
import { provideTorioki } from 'torioki/angular'
import { api } from './api'
import { routes } from './app.routes'

export const appConfig: ApplicationConfig = {
  providers: [
    // The parameters of a route, and what it has resolved, are the inputs of its component.
    provideRouter(routes, withComponentInputBinding()),
    provideClientHydration(withEventReplay()),
    provideTorioki({ client: api }),
  ],
}

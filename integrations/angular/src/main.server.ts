import { RESPONSE_INIT } from '@angular/core'
import { type BootstrapContext, bootstrapApplication } from '@angular/platform-browser'
import { App } from './app/app'
import { serverConfig } from './app/app.config.server'

/** Called for each request, so its answer is this visitor's. There is none while `ng build` looks for the routes. */
export default (context: BootstrapContext) =>
  bootstrapApplication(App, serverConfig(context.platformRef.injector.get(RESPONSE_INIT, null)), context)

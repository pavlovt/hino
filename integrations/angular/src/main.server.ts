import { type BootstrapContext, bootstrapApplication } from '@angular/platform-browser'
import { App } from './app/app'
import { serverConfig } from './app/app.config.server'

/** Called for each request, with a platform of its own, which has the request and the answer. */
export default (context: BootstrapContext) =>
  bootstrapApplication(App, serverConfig(context.platformRef.injector), context)

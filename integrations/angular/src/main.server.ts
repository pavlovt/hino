import { type BootstrapContext, bootstrapApplication } from '@angular/platform-browser'
import { App } from './app/app'
import { serverConfig } from './app/app.config.server'

/** Called for each request. */
export default (context: BootstrapContext) => bootstrapApplication(App, serverConfig, context)

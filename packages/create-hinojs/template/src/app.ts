import { type AppOptions, createApp } from 'hinojs'
import { HelloController } from './hello.controller.js'

/** The app's options, apart from `main.ts`, so that a test builds the same app. */
export const options = {
  // A new controller goes in this list. Services need no list: `inject()` finds them.
  controllers: [HelloController],
  health: true, // GET /health
} satisfies AppOptions

export const buildApp = () => createApp(options)

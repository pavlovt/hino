// Every request under /api goes to Hino, better-auth's routes included.
import { defineHandler } from 'nuxt/server'
import { tracker } from 'tracker-api'

export default defineHandler(async (event) => (await tracker()).fetch(event.req))

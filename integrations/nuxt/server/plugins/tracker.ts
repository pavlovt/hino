import { defineNitroPlugin } from 'nitropack/runtime'
import { stopTracker } from 'tracker-api'

// The server is stopping: the API ends its open streams and closes the database.
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('close', stopTracker)
})

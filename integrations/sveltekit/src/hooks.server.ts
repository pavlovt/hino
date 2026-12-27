import { stopTracker } from 'tracker-api'

// adapter-node has finished its requests. Now the API can close its database.
process.on('sveltekit:shutdown', stopTracker)

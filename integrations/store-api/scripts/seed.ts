// Fills an empty store with made-up rows: pnpm db:seed. `pnpm dev` does it by itself.
// Only one process can use PGlite's folder at a time, so stop the store first.
import { startStore } from '../src/index.js'

// The passwords are in the repository, and one of the accounts is an admin.
if (process.env.NODE_ENV === 'production') throw new Error('The seed is for development only')

// It says in the log when it has written rows. A store that has categories already is left as it is.
await (await startStore({ ...process.env, DEVELOPMENT: 'true' })).close()

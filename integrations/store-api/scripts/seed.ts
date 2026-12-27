// Fills an empty store with made-up rows: pnpm db:seed
// Only one process can use PGlite's folder at a time, so stop the store first.
import { createApp } from 'hinojs'
import { options } from '../src/app.js'
import { Seed, seedAccounts } from '../src/seed.js'

// The passwords are in the repository, and one of the accounts is an admin.
if (process.env.NODE_ENV === 'production') throw new Error('The seed is for development only')

const app = await createApp({ ...options, providers: [...options.providers, Seed] })
try {
  const done = await app.get(Seed).run()
  console.log(
    done
      ? `Done. Sign in as ${seedAccounts.customer.email} or ${seedAccounts.admin.email}, password: ${seedAccounts.customer.password}`
      : 'The store has categories already: nothing was written.',
  )
} finally {
  await app.close()
}

// Work that runs once and ends: a backfill, a repair. `npx tsx examples/tasks/task.ts`.
import { runTask } from 'hinojs/tasks'
import { options, Users } from './app.js'

// The app is made from the options without serving: no port, no consumers, no schedules.
await runTask(options, async ({ app, signal }) => {
  const users = app.get(Users)
  for (const email of ['ada@example.com', 'bob@example.com']) {
    signal.throwIfAborted()
    await users.add(email)
  }
  console.log(`${users.rows.length} users`)
})

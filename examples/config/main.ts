import { parseConfig } from 'hinojs'
import { listen } from 'hinojs/node'
import { buildApp, EnvSchema } from './app.js'

// Start it with: PUBLIC_URL=http://localhost:3000 pnpm tsx examples/config/main.ts
// Without PUBLIC_URL the app does not start, and the error names the variable.
const app = await buildApp()

// Outside a class there is no inject(): read the value from the app, or parse it again.
await listen(app, { port: parseConfig(EnvSchema).PORT })

import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// The endpoint is http://localhost:3000/mcp. Give that address to an MCP client.
await listen(await buildApp(), { port: 3000 })

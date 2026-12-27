// The tests of the outbox on libSQL over HTTP. Needs a server that has nothing else in it:
//   docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/tursodatabase/libsql-server
//   LIBSQL_URL=http://127.0.0.1:8080 pnpm exec vitest run test/outbox/on-libsql-server.test.ts
import { test } from 'vitest'

if (process.env.LIBSQL_URL) {
  process.env.HINO_TEST_SQLITE = 'libSQL in a server'
  await import('./outbox.test.js')
  await import('./given-up.test.js')
} else {
  test.skip('needs LIBSQL_URL', () => {})
}

import { decorators } from 'hinojs/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [decorators()],
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Vite gives the ES build of `graphql` to the files of this package. Hino has to get the same one.
    server: { deps: { inline: ['hinojs'] } },
  },
})

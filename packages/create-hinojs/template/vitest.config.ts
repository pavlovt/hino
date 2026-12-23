import { decorators } from 'hinojs/vite'
import { defineConfig } from 'vitest/config'

// Vitest does not compile standard decorators by itself. This plugin does, with esbuild.
export default defineConfig({
  plugins: [decorators()],
  test: { include: ['src/**/*.test.ts'] },
})

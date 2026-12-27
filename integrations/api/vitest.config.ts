import { decorators } from 'hinojs/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({ plugins: [decorators()], test: { testTimeout: 30_000 } })

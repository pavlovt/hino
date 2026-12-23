import { defineConfig } from 'vitest/config'
import { decorators } from './src/vite/index.js'

export default defineConfig({
  plugins: [decorators()],
  test: {
    include: ['test/**/*.test.ts'],
  },
})

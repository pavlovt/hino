// The config of Vitest in an application: without the plugin, Vite cannot read the decorators.
import { decorators } from 'hinojs/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({ plugins: [decorators()] })

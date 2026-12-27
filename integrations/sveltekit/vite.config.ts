import adapter from '@sveltejs/adapter-node'
import { sveltekit } from '@sveltejs/kit/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [sveltekit({ adapter: adapter() })],
  // Node loads the API as it is, compiled by its own build. Without this Vite would take a package of
  // the workspace for a part of this app and bundle it.
  ssr: { external: ['tracker-api'] },
})

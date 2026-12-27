import { braceml } from '@braceml/svelte'
import adapter from '@sveltejs/adapter-node'
import { sveltekit } from '@sveltejs/kit/vite'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

export default defineConfig({
  // SvelteKit 3 has no svelte.config.js. braceml() goes before vitePreprocess().
  plugins: [sveltekit({ adapter: adapter(), preprocess: [braceml(), vitePreprocess()] })],
})

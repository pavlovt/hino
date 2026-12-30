import reRunes from '@re-runes/vue/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  // re-runes first: it sees the code as it was written.
  plugins: [reRunes(), vue()],
  resolve: {
    // pnpm can install a copy for the app and another for torioki (their peers differ), and the bundle takes one.
    dedupe: ['@re-runes/vue', 'vue'],
  },
  // The plugin writes this import into the rune files of tracker-client after Vite has looked for dependencies.
  // Found that late, it would load the page a second time on a first start.
  optimizeDeps: { include: ['tracker-client > torioki/re-runes/vue'] },
  // For `pnpm dev`: the API runs beside Vite (`pnpm dev:api`), and the browser knows one origin only, so its
  // cookies work. The built app needs no proxy: server.js serves both.
  server: { proxy: { '/api': process.env.TRACKER_API ?? 'http://localhost:4000' } },
});

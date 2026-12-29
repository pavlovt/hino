import reRunes from '@re-runes/vue/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  // re-runes first: it sees the code as it was written.
  plugins: [reRunes(), vue()],
  // For `pnpm dev`: the API runs beside Vite (`pnpm dev:api`), and the browser knows one origin only, so its
  // cookies work. The built app needs no proxy: server.js serves both.
  server: { proxy: { '/api': process.env.STORE_API ?? 'http://localhost:4000' } },
});

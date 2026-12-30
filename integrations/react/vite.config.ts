import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import reRunes from '@re-runes/react/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  // re-runes first: React Compiler must see what it writes.
  plugins: [reRunes(), react(), babel({ presets: [reactCompilerPreset()] })],
  resolve: {
    // pnpm installs one copy of @re-runes/react for the app and another for torioki (their peers differ), and
    // the bundle takes one.
    dedupe: ['@re-runes/react'],
  },
  // The plugin writes this import into the rune files of tracker-client after Vite has looked for dependencies.
  // Found that late, it would load the page a second time on a first start.
  optimizeDeps: { include: ['tracker-client > torioki/re-runes/react'] },
  // For `pnpm dev`: the API runs beside Vite (`pnpm dev:api`), and the browser knows one origin only, so its
  // cookies work. The built app needs no proxy: server.js serves both.
  server: { proxy: { '/api': process.env.TRACKER_API ?? 'http://localhost:4000' } },
});

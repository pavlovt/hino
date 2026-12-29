import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import reRunes from '@re-runes/react/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  // re-runes first: React Compiler must see what it writes.
  plugins: [reRunes(), react(), babel({ presets: [reactCompilerPreset()] })],
  // For `pnpm dev`: the API runs beside Vite (`pnpm dev:api`), and the browser knows one origin only, so its
  // cookies work. The built app needs no proxy: server.js serves both.
  server: { proxy: { '/api': process.env.STORE_API ?? 'http://localhost:4000' } },
});

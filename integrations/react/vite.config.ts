import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import reRunes from '@re-runes/react/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  // re-runes first: React Compiler must see what it writes.
  plugins: [reRunes(), react(), babel({ presets: [reactCompilerPreset()] })],
  // BRIDGE torioki/re-runes: remove when torioki 0.31.0 and @re-runes/* 0.19.0 are on npm (PLAN.md, M53 6b).
  // An exact match: `torioki/re-runes/react` itself stays as it is.
  resolve: {
    alias: [{ find: /^torioki\/re-runes$/, replacement: 'torioki/re-runes/react' }],
    // pnpm installs one copy of @re-runes/react for the app and another for torioki (their peers differ), and
    // the bundle takes one.
    dedupe: ['@re-runes/react'],
  },
  // For `pnpm dev`: the API runs beside Vite (`pnpm dev:api`), and the browser knows one origin only, so its
  // cookies work. The built app needs no proxy: server.js serves both.
  server: { proxy: { '/api': process.env.TRACKER_API ?? 'http://localhost:4000' } },
});

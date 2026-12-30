import reRunes from '@re-runes/react/vite';
import { defineConfig } from 'vitest/config';

// The rune files are compiled for React here. The cases name no framework: test/mount.tsx is the only file that does.
export default defineConfig({
  plugins: [reRunes()],
  // BRIDGE torioki/re-runes: remove when torioki 0.31.0 and @re-runes/* 0.19.0 are on npm (PLAN.md, M53 6b).
  // An exact match: `torioki/re-runes/react` itself stays as it is.
  resolve: {
    alias: [{ find: /^torioki\/re-runes$/, replacement: 'torioki/re-runes/react' }],
    dedupe: ['@re-runes/react', 'react', 'react-dom'],
  },
  test: {
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'http://localhost:3000/' } },
    // Through Vite, for the alias and for one copy of re-runes, and so that each tab of a test has its own.
    server: { deps: { inline: [/torioki/, /@re-runes/] } },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

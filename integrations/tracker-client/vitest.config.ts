import { fileURLToPath } from 'node:url';
import react from '@re-runes/react/vite';
import vue from '@re-runes/vue/vite';
import { defineConfig, type TestProjectInlineConfiguration } from 'vitest/config';

// The same cases once for each framework: the rune files are compiled for it, and its `mount` renders. Only the files
// named here know the framework. One of them alone: `pnpm test --project=vue`.
const frameworks = {
  react: { plugin: react, mount: './test/mount.tsx', packages: ['react', 'react-dom'] },
  vue: { plugin: vue, mount: './test/mount-vue.ts', packages: ['vue'] },
};

export default defineConfig({
  test: {
    projects: Object.entries(frameworks).map(
      ([name, { plugin, mount, packages }]): TestProjectInlineConfiguration => ({
        plugins: [plugin()],
        resolve: {
          alias: [
            // BRIDGE torioki/re-runes: remove when torioki 0.31.0 and @re-runes/* 0.19.0 are on npm (PLAN.md, M53 6b).
            // An exact match: `torioki/re-runes/react` itself stays as it is.
            { find: /^torioki\/re-runes$/, replacement: `torioki/re-runes/${name}` },
            { find: /^\.\/mount$/, replacement: fileURLToPath(new URL(mount, import.meta.url)) },
          ],
          dedupe: [`@re-runes/${name}`, ...packages],
        },
        test: {
          name,
          environment: 'jsdom',
          environmentOptions: { jsdom: { url: 'http://localhost:3000/' } },
          // Through Vite, for the alias and for one copy of re-runes, and so that each tab of a test has its own.
          server: { deps: { inline: [/torioki/, /@re-runes/] } },
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      }),
    ),
  },
});

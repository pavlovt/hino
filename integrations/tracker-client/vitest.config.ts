import { fileURLToPath } from 'node:url';
import { ownImports } from '@re-runes/core/vite';
import react from '@re-runes/react/vite';
import { langOf, parseScript, transform } from '@re-runes/transform';
import vue from '@re-runes/vue/vite';
import { defineConfig, type TestProjectInlineConfiguration } from 'vitest/config';

// re-runes has no plugin of Vite for Angular, only builders of the Angular CLI, which do this to each file.
const angular = () => ({
  name: 're-runes:angular',
  enforce: 'pre' as const,
  transform(source: string, id: string) {
    if (!id.endsWith('.ts') || id.includes('node_modules')) return null;
    const own = '@re-runes/angular';
    const code = ownImports(source, own, id, (text, file) => [{ ast: parseScript(text, langOf(file), file), at: 0 }]);
    const target = { package: own, runtime: `${own}/internal`, framework: 'Angular', tracking: true, moduleMarkers: true };
    return transform(code, id, { target }) ?? (code === source ? null : { code, map: null });
  },
});

// The same cases once for each framework: the rune files are compiled for it, and its `mount` renders. Only the files
// named here know the framework. One of them alone: `pnpm test --project=vue`.
const frameworks: Record<string, { plugin: () => any; mount: string; packages: string[] }> = {
  react: { plugin: react, mount: './test/mount.tsx', packages: ['react', 'react-dom'] },
  vue: { plugin: vue, mount: './test/mount-vue.ts', packages: ['vue'] },
  angular: { plugin: angular, mount: './test/mount-angular.ts', packages: ['@angular/core'] },
};

export default defineConfig({
  test: {
    projects: Object.entries(frameworks).map(
      ([name, { plugin, mount, packages }]): TestProjectInlineConfiguration => ({
        plugins: [plugin()],
        resolve: {
          alias: [{ find: /^\.\/mount$/, replacement: fileURLToPath(new URL(mount, import.meta.url)) }],
          dedupe: [`@re-runes/${name}`, ...packages],
        },
        test: {
          name,
          environment: 'jsdom',
          environmentOptions: { jsdom: { url: 'http://localhost:3000/' } },
          // Through Vite, for the alias and for one copy of re-runes, and so that each tab of a test has its own.
          server: { deps: { inline: [/getby\.js/, /@re-runes/] } },
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      }),
    ),
  },
});

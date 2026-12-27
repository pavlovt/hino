import { braceml } from '@braceml/svelte'
import adapter from '@sveltejs/adapter-node'
import { sveltekit } from '@sveltejs/kit/vite'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'
import { defaultClientConditions, defaultServerConditions, defineConfig } from 'vite'

// Which set of operations the pages get. `#lib/operations/*` in package.json has two paths: the queries as
// objects, and with the condition `operations-tada` the queries as text. The condition is only given here.
const set = process.env.STORE_OPERATIONS || 'objects'
if (set !== 'objects' && set !== 'tada') throw new Error(`STORE_OPERATIONS is "objects" or "tada", not "${set}"`)
const condition = 'operations-tada'

export default defineConfig({
  // SvelteKit 3 has no svelte.config.js. braceml() goes before vitePreprocess().
  plugins: [
    sveltekit({
      adapter: adapter(),
      preprocess: [braceml(), vitePreprocess()],
      // For the type check: `braceml check` runs `svelte-kit sync`, which writes this into the tsconfig that ours
      // extends. The option is deprecated, but tsconfig.json itself cannot read a variable.
      ...(set === 'tada' && {
        typescript: {
          config: (config: Record<string, any>) => {
            config.compilerOptions.customConditions = [condition]
          },
        },
      }),
    }),
  ],
  ...(set === 'tada' && {
    resolve: { conditions: [condition, ...defaultClientConditions] },
    ssr: { resolve: { conditions: [condition, ...defaultServerConditions] } },
  }),
})

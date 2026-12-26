import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')

/** The file from its first import on, without what only its type check needs. */
const code = (text: string) =>
  text
    .slice(text.search(/^import /m))
    .replace(/^declare const .*\n\n?/gm, '')
    .trim()

const guide = read('../../docs/runtimes.md')
const blocks = [...guide.matchAll(/^```ts(?: no-check)?\n(.*?)^```$/gms)].map((match) => match[1]!.trim())

test.each(['bun', 'deno', 'listen', 'lambda', 'azure'])(
  'docs/runtimes.md shows %s.ts as pnpm check:runtimes runs it',
  (file) => {
    const source = code(read(`./${file}.ts`))
    // Bun and Deno run the TypeScript, and the guide names the file that is there.
    const shown = file === 'bun' || file === 'deno' ? source.replace("'./app.js'", "'./app.ts'") : source
    expect(blocks).toContain(shown)
  },
)

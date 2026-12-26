import { expect, test } from 'vitest'
import { decorators } from '../../src/vite/index.js'

// Every test of this repository goes through the plugin, in vitest.config.ts. These call it
// as Vite does, to see what it does with one file.
const source = [
  'const mark = (value: unknown, _context: ClassDecoratorContext) => value as never',
  '@mark',
  'export class Service {}',
].join('\n')

test('standard decorators are lowered, with a source map that names the file', async () => {
  const result = await decorators().transform(source, '/app/src/service.ts')
  expect(result).toBeDefined()
  expect(result!.code).not.toContain('@mark')
  expect(result!.code).toContain('Service')
  // The types are gone too: what comes out is JavaScript.
  expect(result!.code).not.toContain('ClassDecoratorContext')
  expect(JSON.parse(result!.map).sources).toEqual(['/app/src/service.ts'])
})

test("what Vite adds after `?` is not part of the file's name", async () => {
  const result = await decorators().transform(source, '/app/src/service.ts?v=123')
  expect(result!.code).not.toContain('@mark')
  expect(JSON.parse(result!.map).sources).toEqual(['/app/src/service.ts'])
})

test('a .tsx file is read as TSX', async () => {
  const result = await decorators().transform(`${source}\nexport const view = <p>hello</p>`, '/app/view.tsx')
  expect(result!.code).not.toContain('@mark')
  // JSX stays for Vite, which compiles it with the runtime of the project, `hono/jsx` too.
  expect(result!.code).toContain('<p>')
  expect(result!.code).not.toContain('React.createElement')
})

test('a file with nothing to lower is left to Vite', async () => {
  const plugin = decorators()
  // No `@` in it.
  expect(await plugin.transform('export const one: number = 1', '/app/src/one.ts')).toBeUndefined()
  // Not TypeScript.
  expect(await plugin.transform(source, '/app/src/service.js')).toBeUndefined()
  expect(await plugin.transform(source, '/app/src/service.ts.txt')).toBeUndefined()
  // A dependency is published as JavaScript, and is not this plugin's to compile.
  expect(await plugin.transform(source, '/app/node_modules/pkg/service.ts')).toBeUndefined()
})

test('`include` chooses the files', async () => {
  const plugin = decorators({ include: /\.model\.ts$/ })
  expect(await plugin.transform(source, '/app/src/service.ts')).toBeUndefined()
  expect((await plugin.transform(source, '/app/src/user.model.ts'))!.code).not.toContain('@mark')
})

test('`target` is the esbuild target: at `esnext` decorators are left as they are', async () => {
  const result = await decorators({ target: 'esnext' }).transform(source, '/app/src/service.ts')
  expect(result!.code).toContain('@mark')
})

test('the plugin runs before the others, under its own name', () => {
  expect(decorators()).toMatchObject({ name: 'hino:decorators', enforce: 'pre' })
})

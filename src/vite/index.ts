/**
 * Vite / Vitest plugin that compiles standard (TC39) decorators.
 *
 * Vite 8 transforms TypeScript with Oxc, which only understands legacy decorators and
 * passes standard ones through untouched. This plugin lowers them with esbuild first.
 * esbuild must be installed in the project.
 */
export interface DecoratorsPluginOptions {
  /** Files to transform. Defaults to TypeScript sources outside node_modules. */
  include?: RegExp
  /** esbuild target. Must be below `esnext`, or decorators are left as they are. */
  target?: string
}

interface TransformResult {
  code: string
  map: string
}

export interface DecoratorsPlugin {
  name: string
  enforce: 'pre'
  transform(code: string, id: string): Promise<TransformResult | undefined>
}

export function decorators(options: DecoratorsPluginOptions = {}): DecoratorsPlugin {
  const include = options.include ?? /\.[cm]?tsx?$/
  const target = options.target ?? 'es2022'
  let esbuild: typeof import('esbuild') | undefined

  return {
    name: 'hino:decorators',
    enforce: 'pre',
    async transform(code, id) {
      const file = id.split('?', 1)[0] ?? id
      if (!include.test(file) || file.includes('/node_modules/') || !code.includes('@')) return undefined
      esbuild ??= await import('esbuild')
      const result = await esbuild.transform(code, {
        loader: file.endsWith('x') ? 'tsx' : 'ts',
        target,
        sourcemap: true,
        sourcefile: file,
        tsconfigRaw: { compilerOptions: { experimentalDecorators: false, useDefineForClassFields: true } },
      })
      return { code: result.code, map: result.map }
    },
  }
}

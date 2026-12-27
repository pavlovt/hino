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
      // Not `test()`, which with the flag `g` goes on where it stopped the last time.
      if (file.search(include) < 0 || /[\\/]node_modules[\\/]/.test(file) || !code.includes('@'))
        return undefined
      esbuild ??= await import('esbuild')
      const result = await esbuild.transform(code, {
        loader: file.endsWith('x') ? 'tsx' : 'ts',
        target,
        sourcemap: true,
        sourcefile: file,
        // Vite compiles JSX afterwards, with the runtime that the project has set. A comment that
        // names the runtime of one file would be lost on the way, so esbuild compiles that one.
        jsx: /@jsxImportSource\s/.test(code)
          ? 'automatic'
          : /@jsx\s|@jsxRuntime\s+classic/.test(code)
            ? 'transform'
            : 'preserve',
        tsconfigRaw: { compilerOptions: { experimentalDecorators: false, useDefineForClassFields: true } },
      })
      return { code: result.code, map: result.map }
    },
  }
}

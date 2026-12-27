import { type AbstractClass, setClassMeta } from '../metadata.js'
import { INJECTABLE, PROVIDERS } from './container.js'
import { Scope } from './tokens.js'

export interface InjectableOptions {
  scope?: Scope
}

/** Marks a class as a provider. hino creates it on first use; it does not need to be listed anywhere. */
export function Injectable(options: InjectableOptions = {}) {
  return <T extends AbstractClass>(_value: T, context: ClassDecoratorContext<T>): void => {
    setClassMeta(context, INJECTABLE, { scope: options.scope ?? Scope.DEFAULT })
  }
}

/**
 * @internal For a class that a plugin provides: `inject()` of it without the plugin names the plugin. A call
 * and not a decorator: Drizzle Kit compiles these files for a schema that imports from them, and it knows
 * only the decorators that Nest uses.
 */
export function providedBy(token: AbstractClass, plugin: string, entry: string): void {
  PROVIDERS.set(token, { plugin, entry })
}

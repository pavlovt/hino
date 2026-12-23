import { type AbstractClass, setClassMeta } from '../metadata.js'
import { INJECTABLE } from './container.js'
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

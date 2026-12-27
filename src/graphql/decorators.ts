import type { GraphQLResolveInfo } from 'graphql'
import type { Context } from 'hono'
import { INJECTABLE } from '../di/container.js'
import { Scope } from '../di/tokens.js'
import {
  type AbstractClass,
  createMetaKey,
  type MemberContext,
  setClassMeta,
  updateMemberMeta,
} from '../metadata.js'

/** The type whose fields the `@ResolveField()` methods of the class answer. */
export const RESOLVER = createMetaKey<{ type: string | undefined }>('graphqlResolver')

export interface FieldDefinition {
  /** `field` is one of the class's type. */
  kind: 'Query' | 'Mutation' | 'Subscription' | 'field'
  /** The field, where it is not the name of the method. */
  name: string | undefined
}

/** The core reads this key by its name, for guards on a method that is no route. */
export const FIELD = createMetaKey<FieldDefinition>('graphqlField')

/** How the decorator of a field is written. */
export const writtenAs = (kind: FieldDefinition['kind']): string =>
  kind === 'field' ? '@ResolveField()' : `@${kind}()`

/** For a method that answers a field of `Query`, `Mutation` or `Subscription`: `(args, c, info)`. */
export type RootFieldDecorator = <
  This,
  V extends (this: This, args: any, c: Context<any, any, any>, info: GraphQLResolveInfo) => unknown,
>(
  value: V,
  context: ClassMethodDecoratorContext<This, V>,
) => void

/** For a method that answers a field of another type: `(parent, args, c, info)`. */
export type TypeFieldDecorator = <
  This,
  V extends (
    this: This,
    parent: any,
    args: any,
    c: Context<any, any, any>,
    info: GraphQLResolveInfo,
  ) => unknown,
>(
  value: V,
  context: ClassMethodDecoratorContext<This, V>,
) => void

function answers(kind: FieldDefinition['kind'], name: string | undefined) {
  return (_value: unknown, context: ClassMethodDecoratorContext<any, any>): void =>
    updateMemberMeta(context as MemberContext, FIELD, (current) => {
      if (current) {
        throw new Error(
          `hinojs/graphql: the method ${String(context.name)} has ${writtenAs(kind)} and ` +
            `${writtenAs(current.kind)}. A method answers one field: write a second method.`,
        )
      }
      return { kind, name }
    })
}

/**
 * Makes a class one that answers fields of a GraphQL schema, with the methods that have `@Query()`,
 * `@Mutation()`, `@Subscription()` or `@ResolveField()`, and with no other. It is injectable and a singleton.
 * List it in `resolvers` of `graphql()`. `type` is the type that `@ResolveField()` is about.
 */
export function Resolver(type?: string) {
  return <T extends AbstractClass>(_value: T, context: ClassDecoratorContext<T>): void => {
    setClassMeta(context, RESOLVER, { type })
    setClassMeta(context, INJECTABLE, { scope: Scope.DEFAULT })
  }
}

/** The method answers a field of `Query`: the one of its name, or `name`. It gets `(args, c, info)`. */
export function Query(name?: string): RootFieldDecorator {
  return answers('Query', name)
}

/** The method answers a field of `Mutation`: the one of its name, or `name`. It gets `(args, c, info)`. */
export function Mutation(name?: string): RootFieldDecorator {
  return answers('Mutation', name)
}

/**
 * The method answers a field of `Subscription`: the one of its name, or `name`. It gets `(args, c, info)` and
 * returns an async iterable, as an async generator does. What that yields is the value of the field. Needs
 * `graphql({ subscriptions: true })`.
 */
export function Subscription(name?: string): RootFieldDecorator {
  return answers('Subscription', name)
}

/**
 * The method answers a field of the type in `@Resolver('Type')`: the one of its name, or `name`. It gets
 * `(parent, args, c, info)`, and runs for each object that the query asks the field of.
 */
export function ResolveField(name?: string): TypeFieldDecorator {
  return answers('field', name)
}

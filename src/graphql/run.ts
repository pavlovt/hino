import {
  type DocumentNode,
  defaultFieldResolver,
  execute,
  GraphQLError,
  type GraphQLFieldResolver,
  type GraphQLResolveInfo,
  type GraphQLSchema,
  Kind,
  type OperationDefinitionNode,
  parse,
  specifiedRules,
  subscribe,
  type ValidationRule,
  validate,
} from 'graphql'
import type { Context } from 'hono'
import { renewRequest } from '../http/request-scope.js'
import { PERMISSIONS_HELD } from '../operation.js'
import { forgetGuards, guardField } from './fields.js'
import { depthLimit, fieldLimit, noIntrospection, rootFieldLimit, schemaLimit } from './limits.js'
import { noted, noteValue, runnable } from './purpose.js'
import type { EventSources, FieldTable } from './table.js'

export interface RunOptions {
  schema: GraphQLSchema
  table: FieldTable
  sources: EventSources
  maxDepth: number | false
  maxRootFields: number | false
  maxFields: number | false
  maxTokens: number | false
  introspection: boolean
  validationRules: readonly ValidationRule[]
  cache: number | false
}

/** The body of a request, once it was read. */
export interface GraphqlRequest {
  query: string
  operationName: string | null | undefined
  variables: Record<string, unknown> | null | undefined
}

/** The parsed query, and why it may not run. A query that cannot be parsed has no document. */
export type Checked =
  | { document: DocumentNode; errors?: undefined }
  | { document: DocumentNode | undefined; errors: readonly GraphQLError[] }

/** What `parse` says of a text with more than `maxTokens` tokens. It has no code or class of its own. */
const TOO_MANY_TOKENS = /^Syntax Error: Document contains more tha\w \d+ tokens\./

/** The parsed query, or why it cannot be read: a mistake in its syntax, or more than `maxTokens` tokens. */
export function parseQuery(query: string, maxTokens: number | false): DocumentNode | GraphQLError {
  try {
    return parse(query, maxTokens === false ? undefined : { maxTokens })
  } catch (error) {
    if (!(error instanceof GraphQLError)) throw error
    if (!TOO_MANY_TOKENS.test(error.message)) return error
    return new GraphQLError(`The query has more than ${maxTokens} tokens`, {
      extensions: { code: 'TOO_LARGE' },
    })
  }
}

/**
 * The fields of `Mutation` run one after the other so that each sees what the one before it wrote. So the loaders
 * forget their rows before each, and still collect inside of it. The guards of a field are asked again for the same
 * reason: what they read may be what the field before took away. So is the rule of `@Permission()`, not the caller.
 */
function renewForMutation(c: Context, info: GraphQLResolveInfo): void {
  if (info.path.prev !== undefined || info.operation.operation !== 'mutation') return
  renewRequest(c)
  // Not with `onRenew()`: a subscription renews the request before each event, and no guard runs for an event.
  forgetGuards(c)
  PERMISSIONS_HELD.set(c, undefined)
}

/** The longest text of a query that is kept, in characters: a parsed query is many times its text. */
const LONGEST_KEPT = 8 * 1024

/** Parses, validates and runs queries. What does not depend on the query is decided here, once. */
export function createRunner(options: RunOptions) {
  const { schema, table, sources, maxDepth, maxRootFields, maxFields, maxTokens, introspection } = options
  const running = runnable(schema)
  // A schema with a `resolve` of its own runs as a copy, so this does not change what was given.
  for (const field of Object.values(running.getMutationType()?.getFields() ?? {})) {
    const own = field.resolve
    if (!own) continue
    field.resolve = (source, args, c, info) => {
      renewForMutation(c, info)
      return own(source, args, c, info)
    }
  }
  const rules: ValidationRule[] = [
    ...specifiedRules,
    ...(maxDepth === false ? [] : [depthLimit(maxDepth)]),
    ...(maxRootFields === false ? [] : [rootFieldLimit(maxRootFields)]),
    ...(maxFields === false ? [] : [fieldLimit(maxFields)]),
    introspection ? schemaLimit : noIntrospection,
    ...options.validationRules,
  ]
  // "Did you mean `secretField`?" tells what the schema has.
  const hideSuggestions = !introspection
  /** The queries that passed, by their text. The one that was not asked for longest is the first. */
  const kept = options.cache === false ? undefined : new Map<string, DocumentNode>()
  const most = options.cache || 0

  // Asked only for a field that has no `resolve` in the schema.
  const fieldResolver: GraphQLFieldResolver<unknown, Context> = (source, args, c, info) => {
    renewForMutation(c, info)
    try {
      const own = table.get(info.parentType.name)?.get(info.fieldName)
      return noteValue(own ? own(source, args, c, info) : defaultFieldResolver(source, args, c, info))
    } catch (error) {
      throw noted(error)
    }
  }

  return {
    check(query: string): Checked {
      const known = kept?.get(query)
      if (known) {
        kept!.delete(query)
        kept!.set(query, known)
        return { document: known }
      }
      const document = parseQuery(query, maxTokens)
      if (document instanceof GraphQLError) return { document: undefined, errors: [document] }
      const errors = validate(schema, document, rules, { maxErrors: 100, hideSuggestions })
      if (errors.length > 0) return { document, errors }
      if (kept && query.length <= LONGEST_KEPT) {
        if (kept.size >= most) kept.delete(kept.keys().next().value!)
        kept.set(query, document)
      }
      return { document }
    },

    /** Without `data` in the result, nothing ran. A promise only when a resolver gave one. */
    execute(document: DocumentNode, request: GraphqlRequest, c: Context) {
      return execute({
        schema: running,
        document,
        contextValue: c,
        variableValues: request.variables,
        operationName: request.operationName,
        fieldResolver,
        hideSuggestions,
      })
    },

    /**
     * The results of a subscription, or one result without `data` when there is no stream. `admit` is called
     * once the guards of the field have passed, and rejects when the stream may not be opened.
     */
    subscribe(document: DocumentNode, request: GraphqlRequest, c: Context, admit: () => Promise<void>) {
      return subscribe({
        schema: running,
        document,
        contextValue: c,
        variableValues: request.variables,
        operationName: request.operationName,
        fieldResolver,
        hideSuggestions,
        // Asked only for a field that has no `subscribe` in the schema.
        subscribeFieldResolver: async (source, args, _c, info) => {
          const { row, resolver } = sources.get(info.fieldName)!
          try {
            await guardField(row, c)
            await admit()
            return await noteValue(resolver(source, args, c, info))
          } catch (error) {
            throw noted(error)
          }
        },
      })
    },
  }
}

/** The operation that a request asks for, or `undefined` when it does not say which, or a wrong one. */
export function operationOf(
  document: DocumentNode,
  name: string | null | undefined,
): OperationDefinitionNode | undefined {
  const operations = document.definitions.filter(
    (definition): definition is OperationDefinitionNode => definition.kind === Kind.OPERATION_DEFINITION,
  )
  if (name == null) return operations.length === 1 ? operations[0] : undefined
  return operations.find((operation) => operation.name?.value === name)
}

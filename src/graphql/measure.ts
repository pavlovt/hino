import {
  type DocumentNode,
  type FragmentDefinitionNode,
  GraphQLError,
  type GraphQLSchema,
  getVariableValues,
  Kind,
  print,
  specifiedRules,
  type ValidationRule,
  validate,
} from 'graphql'
import { costMeter } from './cost.js'
import type { GraphqlOptions } from './index.js'
import {
  checkLimit,
  DEFAULT_LIMITS,
  depthLimit,
  fieldLimit,
  rootFieldLimit,
  rootFieldsOf,
  schemaLimit,
  sizeMeter,
} from './limits.js'
import { operationOf, parseQuery } from './run.js'
import { withScalars } from './scalars.js'
import { assertSchema } from './table.js'

/** What {@link graphqlCost} takes: the limits as `graphql()` takes them, and what a client sends. */
export interface GraphqlCostOptions
  extends Pick<
    GraphqlOptions,
    'maxDepth' | 'maxRootFields' | 'maxFields' | 'maxTokens' | 'cost' | 'scalars'
  > {
  /** The variables of the query. */
  variables?: Readonly<Record<string, unknown>>
  /** Which operation to measure, for a text with more than one. */
  operationName?: string
}

/** A limit that refuses a query: a part of {@link GraphqlCost}. */
export interface GraphqlRefusal {
  /** The option of `graphql()` that refuses it. `introspection`: what bounds reading the schema, with it on. */
  readonly limit: 'maxTokens' | 'maxDepth' | 'maxRootFields' | 'maxFields' | 'introspection' | 'cost'
  /** The `extensions.code` that the client gets. */
  readonly code: string
  /** The message that the client gets. */
  readonly message: string
}

/** What a query asks for, as {@link graphqlCost} measures it. */
export interface GraphqlCost {
  /**
   * What `cost.max` is compared with. `undefined` without the option `cost`, and for a query that is refused before
   * its cost is known, since the size of a list is missing or too large: `refusals` says which.
   */
  readonly cost: number | undefined
  /** How deep the fields are nested. `maxDepth` is compared with it. What is under `__schema` or `__type` is not in it. */
  readonly depth: number
  /** How many fields of `Query` or `Mutation` it asks for. `maxRootFields` is compared with it. */
  readonly rootFields: number
  /** The limits that refuse the query. Empty when it may run. */
  readonly refusals: readonly GraphqlRefusal[]
}

const stop = (reason: string): never => {
  throw new Error(`hinojs/graphql: ${reason}`)
}

const lines = (errors: readonly GraphQLError[]) => errors.map(({ message }) => `  ${message}`).join('\n')

/**
 * Says what a query costs and which limits refuse it, without running it:
 * `graphqlCost(schema, '{ books { title } }', { cost })`. The numbers and the messages are those of the endpoint
 * with the same options, and a limit that is left out has the default of `graphql()`.
 *
 * It throws when the query would not run for another reason: a mistake in it, a field that the schema does not
 * have, or variables that do not fit. `schema` has to come from the `graphql` package that Hino loads.
 */
export function graphqlCost(
  schema: GraphQLSchema,
  query: string | DocumentNode,
  options: GraphqlCostOptions = {},
): GraphqlCost {
  const { variables, operationName, cost } = options
  const { maxDepth, maxRootFields, maxFields, maxTokens } = {
    maxDepth: options.maxDepth ?? DEFAULT_LIMITS.maxDepth,
    maxRootFields: options.maxRootFields ?? DEFAULT_LIMITS.maxRootFields,
    maxFields: options.maxFields ?? DEFAULT_LIMITS.maxFields,
    maxTokens: options.maxTokens ?? DEFAULT_LIMITS.maxTokens,
  }
  checkLimit(maxDepth, 'maxDepth')
  checkLimit(maxRootFields, 'maxRootFields')
  checkLimit(maxFields, 'maxFields')
  checkLimit(maxTokens, 'maxTokens')
  assertSchema(schema)
  const used = withScalars(schema, options.scalars)

  const parsed = typeof query === 'string' ? parseQuery(query, false) : query
  if (parsed instanceof GraphQLError) return stop(`the query cannot be read: ${parsed.message}`)
  const wrong = validate(used, parsed, specifiedRules)
  if (wrong.length > 0) stop(`the query does not fit the schema:\n${lines(wrong)}`)
  const operation = operationOf(parsed, operationName)
  if (!operation) {
    return stop(
      operationName === undefined
        ? 'the query has no operation, or more than one. Say which with `operationName`.'
        : `the query has no operation with the name ${operationName}.`,
    )
  }
  const { errors } = getVariableValues(used, operation.variableDefinitions ?? [], variables ?? {})
  if (errors) stop(`the variables do not fit the query:\n${lines(errors)}`)

  const refusals: GraphqlRefusal[] = []
  const refuse = (limit: GraphqlRefusal['limit'], error: GraphQLError) =>
    void refusals.push({ limit, code: String(error.extensions.code), message: error.message })
  // By the rules themselves: they look at each operation of the text, as the endpoint does.
  const apply = (limit: GraphqlRefusal['limit'], rule: ValidationRule) => {
    for (const error of validate(used, parsed, [rule])) refuse(limit, error)
  }
  // A client sends a document as text.
  const read = parseQuery(typeof query === 'string' ? query : print(query), maxTokens)
  if (read instanceof GraphQLError) refuse('maxTokens', read)
  if (maxDepth !== false) apply('maxDepth', depthLimit(maxDepth))
  if (maxRootFields !== false) apply('maxRootFields', rootFieldLimit(maxRootFields))
  if (maxFields !== false) apply('maxFields', fieldLimit(maxFields))
  apply('introspection', schemaLimit)
  const measured = cost ? costMeter(used, cost)(parsed, operation, variables) : undefined
  if (measured?.refusal) refuse('cost', measured.refusal)

  return {
    cost: measured?.cost,
    depth: sizeMeter(parsed)(operation).own.depth,
    rootFields: rootFieldsOf(operation, (name) =>
      parsed.definitions.find(
        (each): each is FragmentDefinitionNode =>
          each.kind === Kind.FRAGMENT_DEFINITION && each.name.value === name,
      ),
    ),
    refusals,
  }
}

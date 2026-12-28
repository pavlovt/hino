import {
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  GraphQLError,
  Kind,
  NoSchemaIntrospectionCustomRule,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type ValidationRule,
} from 'graphql'

/** The limits of `graphql()` where the options say nothing. */
export const DEFAULT_LIMITS = { maxDepth: 8, maxRootFields: 10, maxFields: 2_000, maxTokens: 2_000 } as const

/**
 * What a query may ask of `__schema` and `__type` whatever the limits are: the query of GraphiQL, which is 15 fields
 * deep and has about 230 of them. Only what goes beyond it counts.
 */
export const SCHEMA_ROOM = { depth: 15, fields: 250 } as const

/** Whether a field of `Query` reads the schema. `__typename` does not: it says what the answer has anyway. */
const readsSchema = (name: string): boolean => name === '__schema' || name === '__type'

/** Stops the boot for a limit that would let everything through, such as `Number(undefined)`. */
export function checkLimit(limit: number | false | undefined, name: string): void {
  if (limit === undefined || limit === false || (Number.isInteger(limit) && limit >= 1)) return
  throw new Error(
    `hinojs/graphql: \`${name}\` is a whole number from 1 up, or \`false\` for none, not ${limit}.`,
  )
}

/** Fragments that spread one another twice reach numbers that are no longer exact, and then `Infinity`. */
export const MOST = Number.MAX_SAFE_INTEGER

/** What an operation asks for. What is asked of `__schema` and `__type` is apart, those two included. */
interface Size {
  depth: number
  fields: number
  schemaDepth: number
  schemaFields: number
}

/** What measures an operation of the document. */
export function sizeMeter(document: DocumentNode): (operation: OperationDefinitionNode) => Size {
  const fragments = new Map<string, FragmentDefinitionNode>()
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) fragments.set(definition.name.value, definition)
  }
  const none = (): Size => ({ depth: 0, fields: 0, schemaDepth: 0, schemaFields: 0 })
  // Each fragment is measured once. Fragments that spread one another twice would otherwise double the
  // work with each of them, and a short query could hold the process for ever.
  const measured = new Map<string, Size>()
  const sizeOfFragment = (name: string): Size => {
    const known = measured.get(name)
    if (known) return known
    // A fragment that spreads itself ends here. GraphQL's own rules refuse it.
    measured.set(name, none())
    const size = sizeOf(fragments.get(name)?.selectionSet)
    measured.set(name, size)
    return size
  }
  const sizeOfField = (node: FieldNode): Size => {
    const name = node.name.value
    const under = sizeOf(node.selectionSet)
    if (!readsSchema(name)) {
      return { ...under, depth: name === '__typename' ? 0 : under.depth + 1, fields: under.fields + 1 }
    }
    return { depth: 0, fields: 0, schemaDepth: under.depth + 1, schemaFields: under.fields + 1 }
  }
  const sizeOf = (set: SelectionSetNode | undefined): Size => {
    const size = none()
    for (const selection of set?.selections ?? []) {
      const one =
        selection.kind === Kind.FIELD
          ? sizeOfField(selection)
          : selection.kind === Kind.INLINE_FRAGMENT
            ? sizeOf(selection.selectionSet)
            : sizeOfFragment(selection.name.value)
      size.depth = Math.max(size.depth, one.depth)
      size.fields = Math.min(size.fields + one.fields, MOST)
      size.schemaDepth = Math.max(size.schemaDepth, one.schemaDepth)
      size.schemaFields = Math.min(size.schemaFields + one.schemaFields, MOST)
    }
    return size
  }
  return (operation) => sizeOf(operation.selectionSet)
}

/**
 * A validation rule: a query whose fields are nested deeper than `most` is refused before it runs.
 * Fragments are followed, and `__typename` is not counted. `__schema` and `__type` are counted apart, and may be
 * 15 fields deep where `most` is less: so deep is the query that GraphiQL reads the schema with.
 * `graphql({ maxDepth })` has it already; this is the rule alone, for another server.
 */
export function depthLimit(most: number): ValidationRule {
  checkLimit(most, 'depthLimit()')
  return (context) => {
    const sizeOf = sizeMeter(context.getDocument())
    return {
      OperationDefinition(node) {
        const { depth, schemaDepth } = sizeOf(node)
        const refuse = (message: string) =>
          context.reportError(new GraphQLError(message, { nodes: node, extensions: { code: 'TOO_DEEP' } }))
        if (depth > most) refuse(`The query is ${depth} fields deep, and ${most} is the most`)
        const room = Math.max(most, SCHEMA_ROOM.depth)
        if (schemaDepth > room) {
          refuse(`The query reads the schema ${schemaDepth} fields deep, and ${room} is the most`)
        }
      },
    }
  }
}

/**
 * A validation rule: an operation that asks for more than `most` fields is refused, on every level and with what its
 * fragments ask for at each place where they are spread. A few fragments with ten aliases of the next one in each
 * are a short text and millions of fields, and neither the depth nor the number of root fields says so. `@skip` is
 * not looked at. What reads the schema counts from the 251st field on.
 */
export function fieldLimit(most: number): ValidationRule {
  return (context) => {
    const sizeOf = sizeMeter(context.getDocument())
    return {
      OperationDefinition(node) {
        const { fields, schemaFields } = sizeOf(node)
        const count = Math.min(fields + Math.max(0, schemaFields - SCHEMA_ROOM.fields), MOST)
        if (count <= most) return
        context.reportError(
          new GraphQLError(`The operation asks for ${count} fields in all, and ${most} is the most`, {
            nodes: node,
            extensions: { code: 'TOO_MANY_FIELDS' },
          }),
        )
      },
    }
  }
}

/** How many fields of `Query` or `Mutation` an operation asks for, through fragments and with each alias. */
export function rootFieldsOf(
  operation: OperationDefinitionNode,
  fragmentOf: (name: string) => FragmentDefinitionNode | null | undefined,
): number {
  const names = new Set<string>()
  const followed = new Set<string>()
  const collect = (set: SelectionSetNode | undefined): void => {
    for (const selection of set?.selections ?? []) {
      if (selection.kind === Kind.FIELD) {
        if (selection.name.value !== '__typename') names.add((selection.alias ?? selection.name).value)
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        collect(selection.selectionSet)
      } else if (!followed.has(selection.name.value)) {
        followed.add(selection.name.value)
        collect(fragmentOf(selection.name.value)?.selectionSet)
      }
    }
  }
  collect(operation.selectionSet)
  return names.size
}

/**
 * A validation rule: an operation that asks for more than `most` fields of `Query` or `Mutation` is refused.
 * A field that is asked for under several names counts once for each, as it runs once for each:
 * `a: login(...)` and `b: login(...)` are two tries, and one request for the rate limit. `@skip` is not
 * looked at.
 */
export function rootFieldLimit(most: number): ValidationRule {
  return (context) => ({
    OperationDefinition(node) {
      const count = rootFieldsOf(node, (name) => context.getFragment(name))
      if (count <= most) return
      context.reportError(
        new GraphQLError(`The operation asks for ${count} fields at once, and ${most} is the most`, {
          nodes: node,
          extensions: { code: 'TOO_MANY_FIELDS' },
        }),
      )
    },
  })
}

/**
 * A validation rule: `@skip` and `@include` are not for the field of a subscription. Without its one field
 * `subscribe()` of `graphql` 16 throws a `TypeError`, which would be an error of the server.
 */
export const subscriptionHasField: ValidationRule = (context) => ({
  OperationDefinition(node) {
    if (node.operation !== 'subscription') return
    const followed = new Set<string>()
    const check = (set: SelectionSetNode | undefined): void => {
      for (const selection of set?.selections ?? []) {
        const directive = selection.directives?.find(({ name }) => /^(?:skip|include)$/.test(name.value))
        if (directive) {
          context.reportError(
            new GraphQLError(`@${directive.name.value} is not for the field of a subscription`, {
              nodes: directive,
            }),
          )
        }
        if (selection.kind === Kind.INLINE_FRAGMENT) check(selection.selectionSet)
        else if (selection.kind === Kind.FRAGMENT_SPREAD && !followed.has(selection.name.value)) {
          followed.add(selection.name.value)
          check(context.getFragment(selection.name.value)?.selectionSet)
        }
      }
    }
    check(node.selectionSet)
  },
})

/** GraphQL's own rule against reading the schema, whose errors get the code `INTROSPECTION`. */
export const noIntrospection: ValidationRule = (context) =>
  NoSchemaIntrospectionCustomRule(
    Object.create(context, {
      reportError: {
        value: ({ message, nodes }: GraphQLError) =>
          context.reportError(new GraphQLError(message, { nodes, extensions: { code: 'INTROSPECTION' } })),
      },
    }),
  )

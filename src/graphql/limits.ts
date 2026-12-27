import {
  type FragmentDefinitionNode,
  GraphQLError,
  Kind,
  NoSchemaIntrospectionCustomRule,
  type SelectionSetNode,
  type ValidationRule,
} from 'graphql'

/** Stops the boot for a limit that would let everything through, such as `Number(undefined)`. */
export function checkLimit(limit: number | false | undefined, name: string): void {
  if (limit === undefined || limit === false || (Number.isInteger(limit) && limit >= 1)) return
  throw new Error(
    `hinojs/graphql: \`${name}\` is a whole number from 1 up, or \`false\` for none, not ${limit}.`,
  )
}

/**
 * A validation rule: a query whose fields are nested deeper than `most` is refused before it runs.
 * Fragments are followed. A field whose name starts with `__` is not counted, nor what is under it.
 * `graphql({ maxDepth })` has it already; this is the rule alone, for another server.
 */
export function depthLimit(most: number): ValidationRule {
  checkLimit(most, 'depthLimit()')
  return (context) => {
    const fragments = new Map<string, FragmentDefinitionNode>()
    for (const definition of context.getDocument().definitions) {
      if (definition.kind === Kind.FRAGMENT_DEFINITION) fragments.set(definition.name.value, definition)
    }
    // Each fragment is measured once. Fragments that spread one another twice would otherwise double the
    // work with each of them, and a short query could hold the process for ever.
    const measured = new Map<string, number>()
    const depthOfFragment = (name: string): number => {
      const known = measured.get(name)
      if (known !== undefined) return known
      // A fragment that spreads itself ends here. GraphQL's own rules refuse it.
      measured.set(name, 0)
      const depth = depthOf(fragments.get(name)?.selectionSet)
      measured.set(name, depth)
      return depth
    }
    const depthOf = (set: SelectionSetNode | undefined): number => {
      let depth = 0
      for (const selection of set?.selections ?? []) {
        if (selection.kind === Kind.FIELD) {
          if (!selection.name.value.startsWith('__')) {
            depth = Math.max(depth, 1 + depthOf(selection.selectionSet))
          }
        } else if (selection.kind === Kind.INLINE_FRAGMENT) {
          depth = Math.max(depth, depthOf(selection.selectionSet))
        } else {
          depth = Math.max(depth, depthOfFragment(selection.name.value))
        }
      }
      return depth
    }
    return {
      OperationDefinition(node) {
        const depth = depthOf(node.selectionSet)
        if (depth <= most) return
        context.reportError(
          new GraphQLError(`The query is ${depth} fields deep, and ${most} is the most`, {
            nodes: node,
            extensions: { code: 'TOO_DEEP' },
          }),
        )
      },
    }
  }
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
      const names = new Set<string>()
      const followed = new Set<string>()
      const collect = (set: SelectionSetNode | undefined): void => {
        for (const selection of set?.selections ?? []) {
          if (selection.kind === Kind.FIELD) {
            if (!selection.name.value.startsWith('__')) names.add((selection.alias ?? selection.name).value)
          } else if (selection.kind === Kind.INLINE_FRAGMENT) {
            collect(selection.selectionSet)
          } else if (!followed.has(selection.name.value)) {
            followed.add(selection.name.value)
            collect(context.getFragment(selection.name.value)?.selectionSet)
          }
        }
      }
      collect(node.selectionSet)
      if (names.size <= most) return
      context.reportError(
        new GraphQLError(`The operation asks for ${names.size} fields at once, and ${most} is the most`, {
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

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
 * What a query may ask of `__schema` and `__type` whatever the other limits are: the query of GraphiQL, which is 15
 * fields deep, has 230 of them, and reads the lists in the list `types`. No option makes the fields or the lists more.
 */
export const SCHEMA_ROOM = { depth: 15, fields: 250, lists: 2, nested: 1 } as const

/**
 * The lists of the schema that are as long as the schema is large. Three of them in one another are the size of the
 * schema many times over, and so are two of them under several names. `args` is not one: a field has a few.
 */
const LISTS = new Set([
  'types',
  'directives',
  'fields',
  'interfaces',
  'possibleTypes',
  'enumValues',
  'inputFields',
])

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

/** What is asked for in a part of a query. */
interface Size {
  depth: number
  fields: number
  /** Whether a field has another name in the answer. */
  aliased: boolean
  /** How many of {@link LISTS} are in one another, and at how many places there is one in another. */
  lists: number
  nested: number
}

/** What is asked of the application, and what of `__schema` and `__type`, those two included. */
interface Sizes {
  own: Size
  schema: Size
  /** Whether one of the two is below a field of the application, which can be a list. */
  below: boolean
}

const none = (): Size => ({ depth: 0, fields: 0, aliased: false, lists: 0, nested: 0 })

const together = (a: Size, b: Size): Size => ({
  depth: Math.max(a.depth, b.depth),
  fields: Math.min(a.fields + b.fields, MOST),
  aliased: a.aliased || b.aliased,
  lists: Math.max(a.lists, b.lists),
  nested: Math.min(a.nested + b.nested, MOST),
})

/** What measures an operation of the document. */
export function sizeMeter(document: DocumentNode): (operation: OperationDefinitionNode) => Sizes {
  const fragments = new Map<string, FragmentDefinitionNode>()
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) fragments.set(definition.name.value, definition)
  }
  const nothing = (): Sizes => ({ own: none(), schema: none(), below: false })
  // Each fragment is measured once. Fragments that spread one another twice would otherwise double the
  // work with each of them, and a short query could hold the process for ever.
  const measured = new Map<string, Sizes>()
  const sizeOfFragment = (name: string): Sizes => {
    const known = measured.get(name)
    if (known) return known
    // A fragment that spreads itself ends here. GraphQL's own rules refuse it.
    measured.set(name, nothing())
    const size = sizeOf(fragments.get(name)?.selectionSet)
    measured.set(name, size)
    return size
  }
  const sizeOfField = (node: FieldNode): Sizes => {
    const name = node.name.value
    const { own, schema, below } = sizeOf(node.selectionSet)
    const isList = LISTS.has(name)
    const size: Size = {
      depth: name === '__typename' ? 0 : own.depth + 1,
      fields: own.fields + 1,
      aliased: own.aliased || (node.alias !== undefined && node.alias.value !== name),
      lists: own.lists + (isList ? 1 : 0),
      nested: isList && own.lists > 0 ? 1 : own.nested,
    }
    // An alias of `__schema` itself is one more root field, and is counted there.
    if (readsSchema(name)) return { own: none(), schema: { ...size, aliased: own.aliased }, below: false }
    return { own: size, schema, below: below || schema.fields > 0 }
  }
  const sizeOf = (set: SelectionSetNode | undefined): Sizes => {
    let size = nothing()
    for (const selection of set?.selections ?? []) {
      const one =
        selection.kind === Kind.FIELD
          ? sizeOfField(selection)
          : selection.kind === Kind.INLINE_FRAGMENT
            ? sizeOf(selection.selectionSet)
            : sizeOfFragment(selection.name.value)
      size = {
        own: together(size.own, one.own),
        schema: together(size.schema, one.schema),
        below: size.below || one.below,
      }
    }
    return size
  }
  return (operation) => sizeOf(operation.selectionSet)
}

/** Why the schema may not be read like this. The size of the answer is that of the schema times what is asked. */
function refusedOfSchema({ schema, below }: Sizes): string | undefined {
  if (below) return '`__schema` and `__type` are not for a place below another field'
  if (schema.aliased) return 'An alias is not for a field below `__schema` or `__type`'
  if (schema.lists > SCHEMA_ROOM.lists) {
    return `The query reads ${schema.lists} lists of the schema in one another, and ${SCHEMA_ROOM.lists} is the most`
  }
  if (schema.nested > SCHEMA_ROOM.nested) {
    return `The query reads lists in a list of the schema at ${schema.nested} places, and ${SCHEMA_ROOM.nested} is the most`
  }
  if (schema.fields > SCHEMA_ROOM.fields) {
    return `The query reads ${schema.fields} fields of the schema, and ${SCHEMA_ROOM.fields} is the most`
  }
  return undefined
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
        const { own, schema } = sizeOf(node)
        const refuse = (message: string) =>
          context.reportError(new GraphQLError(message, { nodes: node, extensions: { code: 'TOO_DEEP' } }))
        if (own.depth > most) refuse(`The query is ${own.depth} fields deep, and ${most} is the most`)
        const room = Math.max(most, SCHEMA_ROOM.depth)
        if (schema.depth > room) {
          refuse(`The query reads the schema ${schema.depth} fields deep, and ${room} is the most`)
        }
      },
    }
  }
}

/**
 * A validation rule: an operation that asks for more than `most` fields is refused, on every level and with what its
 * fragments ask for at each place where they are spread. A few fragments with ten aliases of the next one in each
 * are a short text and millions of fields, and neither the depth nor the number of root fields says so. `@skip` is
 * not looked at. What reads the schema is not counted here: see {@link schemaLimit}.
 */
export function fieldLimit(most: number): ValidationRule {
  return (context) => {
    const sizeOf = sizeMeter(context.getDocument())
    return {
      OperationDefinition(node) {
        const { fields } = sizeOf(node).own
        if (fields <= most) return
        context.reportError(
          new GraphQLError(`The operation asks for ${fields} fields in all, and ${most} is the most`, {
            nodes: node,
            extensions: { code: 'TOO_MANY_FIELDS' },
          }),
        )
      },
    }
  }
}

/**
 * A validation rule: what an operation asks for below `__schema` and `__type` is 250 fields at most, without an alias,
 * with no list in a list in a list, and with a list in a list at one place. It runs wherever the schema can be read,
 * also when the other limits are off: the answer is made in memory at once, and nothing else could stop it.
 */
export const schemaLimit: ValidationRule = (context) => {
  const sizeOf = sizeMeter(context.getDocument())
  return {
    OperationDefinition(node) {
      const message = refusedOfSchema(sizeOf(node))
      if (message === undefined) return
      context.reportError(new GraphQLError(message, { nodes: node, extensions: { code: 'TOO_MANY_FIELDS' } }))
    },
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

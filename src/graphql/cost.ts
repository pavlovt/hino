import {
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type GraphQLArgument,
  GraphQLBoolean,
  GraphQLError,
  type GraphQLField,
  type GraphQLInputType,
  type GraphQLNamedType,
  type GraphQLObjectType,
  type GraphQLOutputType,
  type GraphQLSchema,
  getNamedType,
  getNullableType,
  getVariableValues,
  isAbstractType,
  isCompositeType,
  isInterfaceType,
  isIntrospectionType,
  isListType,
  isObjectType,
  Kind,
  type OperationDefinitionNode,
  SchemaMetaFieldDef,
  type SelectionNode,
  type SelectionSetNode,
  TypeMetaFieldDef,
  type ValueNode,
  valueFromAST,
} from 'graphql'
import type { GraphqlCode } from './codes.js'
import { MOST, SCHEMA_ROOM, tooMuchOfSchema } from './limits.js'

export interface FieldCost {
  /** What the field itself costs. From 0 up. Default 1. */
  weight?: number
  /**
   * How many items the list has at most: a number, or the name of the `Int` argument that says it. Of
   * several arguments, such as `['first', 'last']`, the largest that is given counts.
   */
  size?: number | string | readonly string[]
  /** The largest value that an argument named in `size` may have. */
  most?: number
  /**
   * For a field that returns a page and not a list: which lists of the page have the `size`, for example
   * `'items'`, or `['edges', 'nodes']`.
   */
  list?: string | readonly string[]
}

export interface CostOptions {
  /** The most that one operation may cost. */
  max: number
  /** The fields that are no plain field, by `Type.field`, for example `Query.books`. */
  fields?: Readonly<Record<string, FieldCost>>
  /**
   * The size of a list that `fields` gives no size: a list of objects, or one of a field with an `Int`
   * argument, which may say how long it is. Without it such a list stops the boot, so that none is forgotten.
   */
  listSize?: number
}

/** What `fields` says of one field, checked. */
interface Rule {
  weight: number
  /** The number of items, or the arguments that say it. */
  size: number | readonly GraphQLArgument[] | undefined
  most: number | undefined
  /** The fields of the returned page that have the size, in place of the field itself. */
  lists: ReadonlySet<string> | undefined
}

/** The size that a page gives to its lists, and which lists those are. */
interface Page {
  lists: ReadonlySet<string>
  size: number
  key: string
}

/** Says why an operation costs too much, or `undefined` when it may run. */
export type CheckCost = (
  document: DocumentNode,
  operation: OperationDefinitionNode,
  variables: Record<string, unknown> | null | undefined,
) => GraphQLError | undefined

/** What an operation costs, or why that is refused before it is added up. Neither for wrong variables. */
export type MeasureCost = (...args: Parameters<CheckCost>) => {
  readonly cost?: number
  readonly refusal?: GraphQLError
}

/** The fields that read the schema, which no type lists among its own. */
const READS_SCHEMA: ReadonlyMap<string, GraphQLField<unknown, unknown>> = new Map([
  ['__schema', SchemaMetaFieldDef],
  ['__type', TypeMetaFieldDef],
])

const stop = (reason: string): never => {
  throw new Error(`hinojs/graphql: ${reason}`)
}

const checkWhole = (value: number | undefined, name: string): void => {
  if (value === undefined || (Number.isInteger(value) && value >= 1)) return
  stop(`${name} is a whole number from 1 up, not ${value}.`)
}

const listOf = (names: string | readonly string[]): readonly string[] =>
  typeof names === 'string' ? [names] : names

/** How many lists are around a type: 2 for `[[Row!]!]!`. */
function nesting(type: GraphQLOutputType): number {
  const inner = getNullableType(type)
  return isListType(inner) ? 1 + nesting(inner.ofType as GraphQLOutputType) : 0
}

const isInt = (arg: GraphQLArgument): boolean => String(getNullableType(arg.type)) === 'Int'

/** Whether a list must have a size. One of plain values that takes no number is taken for a short one. */
const needsSize = (field: GraphQLField<unknown, unknown>): boolean =>
  nesting(field.type) > 0 && (isCompositeType(getNamedType(field.type)) || field.args.some(isInt))

const objectTypesOf = (schema: GraphQLSchema): GraphQLObjectType[] =>
  Object.values(schema.getTypeMap()).filter(
    (type): type is GraphQLObjectType => isObjectType(type) && !isIntrospectionType(type),
  )

/** Checks one entry of `fields` against the schema. */
function ruleOf(schema: GraphQLSchema, place: string, given: FieldCost): Rule {
  const at = `\`cost.fields['${place}']\``
  const [typeName = '', fieldName = '', ...rest] = place.split('.')
  const type = schema.getType(typeName)
  if (isInterfaceType(type)) {
    stop(`${at} names an interface. Name the field of each object type that has it.`)
  }
  const field = isObjectType(type) && rest.length === 0 ? type.getFields()[fieldName] : undefined
  if (!field) return stop(`${at} is no field of an object type of the schema. Write \`Type.field\`.`)

  const { weight = 1, size, most, list } = given
  if (!Number.isFinite(weight) || weight < 0)
    stop(`the weight of ${at} is a number from 0 up, not ${weight}.`)
  if (list !== undefined && size === undefined) stop(`${at} has \`list\` and no \`size\` for it.`)
  if (most !== undefined && (size === undefined || typeof size === 'number')) {
    stop(`${at} has \`most\`, which is for an argument that \`size\` names.`)
  }
  checkWhole(most, `\`most\` of ${at}`)
  if (size === undefined) return { weight, size, most, lists: undefined }

  // The lists that have the size: the field itself, or lists of the page that it returns.
  let sized = [field]
  if (list === undefined) {
    if (nesting(field.type) === 0) {
      stop(
        `${at} has a \`size\`, and the field returns no list. For a page with a list in it, name it in \`list\`.`,
      )
    }
  } else {
    const page = getNamedType(field.type)
    if (nesting(field.type) > 0 || !isObjectType(page)) {
      return stop(`${at} has \`list\`, which is for a field that returns one object with a list in it.`)
    }
    sized = listOf(list).map((name) => {
      const inner = page.getFields()[name]
      return inner && nesting(inner.type) > 0
        ? inner
        : stop(`${at} names the list \`${name}\`, and ${page.name} has no list of that name.`)
    })
    if (sized.length === 0) stop(`${at} names no list in \`list\`.`)
  }
  const lists = list === undefined ? undefined : new Set(listOf(list))
  if (typeof size === 'number') {
    checkWhole(size, `\`size\` of ${at}`)
    return { weight, size, most, lists }
  }

  if (sized.some(({ type }) => nesting(type) > 1)) {
    stop(`${at} is a list of lists, and an argument says the size of one of them only. Give a number.`)
  }
  const names = listOf(size)
  if (names.length === 0) stop(`${at} names no argument in \`size\`.`)
  const args = names.map((name) => {
    const arg = field.args.find((each) => each.name === name)
    if (!arg || !isInt(arg)) {
      return stop(
        `${at} takes its size from \`${name}\`, and the field has no argument of that name that is an Int.`,
      )
    }
    if (typeof arg.defaultValue === 'number' && arg.defaultValue < 0) {
      stop(`${at} takes its size from \`${name}\`, which is ${arg.defaultValue} by default in the schema.`)
    }
    if (most !== undefined && typeof arg.defaultValue === 'number' && arg.defaultValue > most) {
      stop(`${at} allows ${most} at most, and \`${name}\` is ${arg.defaultValue} by default in the schema.`)
    }
    return arg
  })
  return { weight, size: args, most, lists }
}

/** The lists that need a size and have none. */
function unsized(schema: GraphQLSchema, rules: ReadonlyMap<string, Rule>): string[] {
  const types = objectTypesOf(schema)
  const roots: unknown[] = [schema.getQueryType(), schema.getMutationType(), schema.getSubscriptionType()]
  const returns = (named: GraphQLNamedType, type: GraphQLObjectType) =>
    named === type || (isAbstractType(named) && schema.isSubType(named, type))

  /** Whether every field that returns the type gives this list of it a size. */
  const sizedByPage = (type: GraphQLObjectType, list: string): boolean => {
    if (roots.includes(type)) return false
    const from = types.flatMap((each) =>
      Object.values(each.getFields())
        .filter((field) => returns(getNamedType(field.type), type))
        .map((field) => rules.get(`${each.name}.${field.name}`)),
    )
    return from.length > 0 && from.every((rule) => rule?.lists?.has(list))
  }

  return types.flatMap((type) =>
    Object.values(type.getFields())
      .filter(needsSize)
      .filter((field) => {
        const rule = rules.get(`${type.name}.${field.name}`)
        return rule?.size === undefined && !sizedByPage(type, field.name)
      })
      .map((field) => `${type.name}.${field.name}`),
  )
}

/**
 * Adds up what an operation asks for, before it runs. A field costs its weight and what is asked under it,
 * and a list as often as it has items. It is no validation rule: a rule does not see the variables, and its
 * answer would be kept with the text of the query.
 */
export function costCheck(schema: GraphQLSchema, options: CostOptions): CheckCost {
  const measure = costMeter(schema, options)
  return (document, operation, variables) => measure(document, operation, variables).refusal
}

/** The same with the cost itself, also of an operation that may run. */
export function costMeter(schema: GraphQLSchema, options: CostOptions): MeasureCost {
  const { max, listSize, fields = {} } = options
  if (max === undefined) stop('`cost` needs `max`, the most that one operation may cost.')
  checkWhole(max, '`cost.max`')
  checkWhole(listSize, '`cost.listSize`')
  const rules = new Map(Object.entries(fields).map(([place, given]) => [place, ruleOf(schema, place, given)]))
  if (listSize === undefined) {
    const missing = unsized(schema, rules)
    if (missing.length > 0) {
      stop(
        `\`cost\` does not know how long these lists can be:\n${missing.map((place) => `  ${place}`).join('\n')}\n` +
          'Give each a `size` in `cost.fields`, or all of them one with `cost.listSize`.',
      )
    }
  }

  return (document, operation, given) => {
    const read = getVariableValues(schema, operation.variableDefinitions ?? [], given ?? {}, {
      maxErrors: 50,
    })
    // Then nothing runs: `execute` finds the same and says what is wrong.
    if (!read.coerced) return {}
    const variables = read.coerced
    const fragments = new Map<string, FragmentDefinitionNode>()
    for (const definition of document.definitions) {
      if (definition.kind === Kind.FRAGMENT_DEFINITION) fragments.set(definition.name.value, definition)
    }
    // Each set is added up once for a type. Fragments that spread one another twice would otherwise double
    // the work with each of them.
    const known = new Map<SelectionSetNode, Map<string, number>>()
    /** Whether `__schema` or `__type` is in it, and whether they cost something now. */
    let readsIt = false
    let countsIt = true

    const valueIn = (node: ValueNode, type: GraphQLInputType): unknown => {
      if (node.kind !== Kind.VARIABLE) return valueFromAST(node, type)
      const name = node.name.value
      return Object.hasOwn(variables, name) ? variables[name] : undefined
    }

    /** Whether `@skip` or `@include` takes it out of the query. */
    const leftOut = ({ directives }: SelectionNode): boolean => {
      const says = (name: string) => {
        const value = directives?.find((each) => each.name.value === name)?.arguments?.[0]?.value
        return value && valueIn(value, GraphQLBoolean)
      }
      return says('skip') === true || says('include') === false
    }

    const refusal = (node: FieldNode, message: string, code: GraphqlCode, more: object = {}) =>
      new GraphQLError(message, { nodes: node, extensions: { code, ...more } })

    const sizeOf = (node: FieldNode, args: readonly GraphQLArgument[], most: number | undefined): number => {
      let largest: number | undefined
      for (const { name, type, defaultValue } of args) {
        const written = node.arguments?.find((each) => each.name.value === name)
        const own = written && valueIn(written.value, type)
        // A variable that was not sent leaves the default. `null` does not: the resolver gets it.
        const size = own === undefined ? defaultValue : own
        if (size == null) continue
        // For some databases a negative limit is none at all.
        if (typeof size !== 'number' || size < 0) {
          throw refusal(node, `\`${name}\` of \`${node.name.value}\` is a number from 0 up`, 'BAD_REQUEST')
        }
        if (most !== undefined && size > most) {
          throw refusal(
            node,
            `\`${name}\` of \`${node.name.value}\` is ${size}, and ${most} is the most`,
            'ARGUMENT_TOO_LARGE',
            { argument: name, most },
          )
        }
        largest = Math.max(largest ?? 0, size)
      }
      if (largest !== undefined) return largest
      // Without the names of the arguments: the caller did not write them, and the schema may be closed.
      throw refusal(node, `The query does not say how many of \`${node.name.value}\` it wants`, 'BAD_REQUEST')
    }

    const costOfField = (node: FieldNode, parent: GraphQLObjectType, page: Page | undefined): number => {
      const name = node.name.value
      if (name === '__typename') return 0
      const reads = READS_SCHEMA.get(name)
      if (reads) {
        readsIt = true
        if (!countsIt) return 0
      }
      const place = `${parent.name}.${name}`
      const field = reads ?? parent.getFields()[name]!
      const rule = rules.get(place)
      const named = getNamedType(field.type)

      let size: number | undefined
      if (page?.lists.has(name)) size = page.size
      else if (typeof rule?.size === 'object') size = sizeOf(node, rule.size, rule.most)
      else if (rule?.size !== undefined) size = rule.size
      // The lists of the schema are in memory and no resolver runs for them, so each field of it costs 1.
      else if (needsSize(field) && !isIntrospectionType(parent)) size = listSize! ** nesting(field.type)

      const lists = rule?.lists
      const inner = lists && size !== undefined ? { lists, size, key: `${place} ${size}` } : undefined
      let under = 0
      if (node.selectionSet) {
        // Of an interface or a union the most expensive type counts: which one comes is not known yet.
        const types = isAbstractType(named) ? schema.getPossibleTypes(named) : [named as GraphQLObjectType]
        for (const type of types) under = Math.max(under, costOf(node.selectionSet, type, inner))
      }
      const weight = rule?.weight ?? 1
      if (size === undefined) return weight + under
      // The items are loaded, also when nothing of them is asked for but `__typename`, or of a page only
      // where it ends. So each costs 1 at least.
      return weight + (inner ? Math.max(size, under) : size * Math.max(1, under))
    }

    const costOf = (set: SelectionSetNode, type: GraphQLObjectType, page?: Page): number => {
      const key = page ? `${type.name} ${page.key}` : type.name
      const costs = known.get(set) ?? new Map<string, number>()
      known.set(set, costs)
      const before = costs.get(key)
      if (before !== undefined) return before
      let cost = 0
      for (const selection of set.selections) {
        if (leftOut(selection)) continue
        if (selection.kind === Kind.FIELD) {
          cost += costOfField(selection, type, page)
          continue
        }
        const fragment =
          selection.kind === Kind.INLINE_FRAGMENT ? selection : fragments.get(selection.name.value)
        if (fragment && isFor(fragment.typeCondition?.name.value, type)) {
          cost += costOf(fragment.selectionSet, type, page)
        }
      }
      cost = Math.min(cost, MOST)
      costs.set(key, cost)
      return cost
    }

    /** Whether a fragment on `condition` is asked of an object of the type. */
    const isFor = (condition: string | undefined, type: GraphQLObjectType): boolean => {
      if (condition === undefined || condition === type.name) return true
      const other = schema.getType(condition)
      return isAbstractType(other) && schema.isSubType(other, type)
    }

    const root = schema.getRootType(operation.operation)
    if (!root) return {}
    try {
      let cost = costOf(operation.selectionSet, root)
      if (readsIt) {
        // Once more without it. It has a room of its own, which `max` does not make larger.
        const all = cost
        countsIt = false
        known.clear()
        cost = costOf(operation.selectionSet, root)
        const message = tooMuchOfSchema(all - cost)
        if (message !== undefined) {
          const code: GraphqlCode = 'COST'
          const extensions = { code, cost: all - cost, max: SCHEMA_ROOM.fields }
          return { cost, refusal: new GraphQLError(message, { nodes: operation, extensions }) }
        }
      }
      if (cost <= max) return { cost }
      const refusal = new GraphQLError(`The query costs ${cost}, and ${max} is the most`, {
        nodes: operation,
        extensions: { code: 'COST' satisfies GraphqlCode, cost, max },
      })
      return { cost, refusal }
    } catch (error) {
      if (error instanceof GraphQLError) return { refusal: error }
      throw error
    }
  }
}

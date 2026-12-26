import './polyfill.js'

/** Any concrete class. Constructor parameters are not checked. */
export type Class<T = unknown> = new (...args: any[]) => T
/** Any class, including abstract ones. */
export type AbstractClass<T = unknown> = abstract new (...args: any[]) => T

declare const metaType: unique symbol
/** A typed key for decorator metadata. Create one with {@link createMetaKey}. */
export type MetaKey<T> = symbol & { readonly [metaType]?: T }

/** Creates a metadata key. Keys with the same name are the same key. */
export function createMetaKey<T>(name: string): MetaKey<T> {
  return Symbol.for(`hino:${name}`) as MetaKey<T>
}

const STORE = Symbol.for('hino.store')

interface Store {
  own: Map<symbol, unknown>
  members: Map<string | symbol, Map<symbol, unknown>>
}

/** The part of a decorator context that hino needs. */
export interface MetaContext {
  readonly metadata: DecoratorMetadata
}

export interface MemberContext extends MetaContext {
  readonly name: string | symbol
  readonly kind: string
  readonly static?: boolean
  readonly private?: boolean
}

function ownStore(context: MetaContext): Store {
  // With legacy decorators the second argument is a name or nothing, not a context object.
  const metadata = (context as MetaContext | undefined)?.metadata as Record<PropertyKey, unknown> | undefined
  if (!metadata) {
    throw new Error(
      'hino: a decorator was called without standard decorator metadata. Hino uses standard decorators, ' +
        'not the legacy ones that Nest uses: remove `experimentalDecorators` and `emitDecoratorMetadata` ' +
        "from tsconfig.json, and import 'hinojs' before the decorated class is defined. With Vite or " +
        'Vitest, add the `decorators()` plugin from hinojs/vite.',
    )
  }
  if (!Object.hasOwn(metadata, STORE)) {
    metadata[STORE] = { own: new Map(), members: new Map() } satisfies Store
  }
  return metadata[STORE] as Store
}

/** Stores from the class itself first, then each base class. */
function stores(cls: AbstractClass): Store[] {
  const found: Store[] = []
  let metadata = (cls as { [Symbol.metadata]?: object | null })[Symbol.metadata]
  while (metadata) {
    if (Object.hasOwn(metadata, STORE)) found.push((metadata as Record<PropertyKey, unknown>)[STORE] as Store)
    metadata = Object.getPrototypeOf(metadata)
  }
  return found
}

export function setClassMeta<T>(context: MetaContext, key: MetaKey<T>, value: T): void {
  ownStore(context).own.set(key, value)
}

export function updateClassMeta<T>(
  context: MetaContext,
  key: MetaKey<T>,
  update: (current: T | undefined) => T,
): void {
  const own = ownStore(context).own
  own.set(key, update(own.get(key) as T | undefined))
}

function memberStore(context: MemberContext): Map<symbol, unknown> {
  if (context.static || context.private) {
    throw new Error(`hino: decorators cannot be used on static or private members (${String(context.name)}).`)
  }
  const members = ownStore(context).members
  let member = members.get(context.name)
  if (!member) {
    member = new Map()
    members.set(context.name, member)
  }
  return member
}

export function setMemberMeta<T>(context: MemberContext, key: MetaKey<T>, value: T): void {
  memberStore(context).set(key, value)
}

export function updateMemberMeta<T>(
  context: MemberContext,
  key: MetaKey<T>,
  update: (current: T | undefined) => T,
): void {
  const member = memberStore(context)
  member.set(key, update(member.get(key) as T | undefined))
}

/** Reads class metadata; a subclass value wins over its base class. */
export function getClassMeta<T>(cls: AbstractClass, key: MetaKey<T>): T | undefined {
  for (const store of stores(cls)) {
    if (store.own.has(key)) return store.own.get(key) as T
  }
  return undefined
}

/** What decorators put on one class, without what its base classes have. */
export interface ClassLevel {
  readonly own: ReadonlyMap<symbol, unknown>
  readonly members: ReadonlyMap<string | symbol, ReadonlyMap<symbol, unknown>>
}

/** What decorators put on a class and on each of its base classes, the farthest base first. */
export function classLevels(cls: AbstractClass): ClassLevel[] {
  return stores(cls).reverse()
}

/** What decorators put on the class itself, if any did. */
export function ownLevel(cls: AbstractClass): ClassLevel | undefined {
  return Object.hasOwn(cls, Symbol.metadata) && Object.hasOwn(cls[Symbol.metadata] ?? {}, STORE)
    ? stores(cls)[0]
    : undefined
}

/** What a class and each of its base classes have for `key`, the farthest base first. */
export function collectClassMeta<T>(cls: AbstractClass, key: MetaKey<T>): T[] {
  return stores(cls)
    .reverse()
    .flatMap((store) => (store.own.has(key) ? [store.own.get(key) as T] : []))
}

/** Class metadata of the class itself, without what a base class has. */
export function getOwnClassMeta<T>(cls: AbstractClass, key: MetaKey<T>): T | undefined {
  return ownLevel(cls)?.own.get(key) as T | undefined
}

/** What a member has in the class and in each of its base classes, the farthest base first. */
export function memberLevels(cls: AbstractClass, member: string | symbol): ReadonlyMap<symbol, unknown>[] {
  return stores(cls)
    .reverse()
    .flatMap((store) => store.members.get(member) ?? [])
}

/** Reads metadata of one member; a subclass value wins over its base class. */
export function getMemberMeta<T>(
  cls: AbstractClass,
  member: string | symbol,
  key: MetaKey<T>,
): T | undefined {
  for (const store of stores(cls)) {
    const found = store.members.get(member)
    if (found?.has(key)) return found.get(key) as T
  }
  return undefined
}

/** All members that carry `key`, base-class members first. A subclass replaces a member of the same name. */
export function getMembersWith<T>(
  cls: AbstractClass,
  key: MetaKey<T>,
): Array<[name: string | symbol, value: T]> {
  const result = new Map<string | symbol, T>()
  for (const store of stores(cls).reverse()) {
    for (const [name, member] of store.members) {
      if (member.has(key)) result.set(name, member.get(key) as T)
    }
  }
  return [...result]
}

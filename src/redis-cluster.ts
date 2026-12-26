/** @internal Whether a client is of a Redis Cluster. The `Cluster` of ioredis says so itself. */
export const isCluster = (client: unknown): boolean =>
  (client as { isCluster?: unknown } | null | undefined)?.isCluster === true

/** Whether Redis Cluster places every key that begins like this by the same part of it. */
function hasHashTag(start: string): boolean {
  const open = start.indexOf('{')
  return open !== -1 && start.indexOf('}', open) > open + 1
}

/**
 * @internal Whether a store must itself see to it that the keys of one step are on one node of a
 * cluster. Not on a single Redis, whose keys stay as they are, and not when the prefix has a hash
 * tag: that puts all keys on one node, as those who chose one want it.
 */
export function mustPlaceKeys(client: unknown, prefix: string, cluster = isCluster(client)): boolean {
  if (!cluster) return false
  const { keyPrefix } = (client as { options?: { keyPrefix?: unknown } }).options ?? {}
  const start = (typeof keyPrefix === 'string' ? keyPrefix : '') + prefix
  if (hasHashTag(start)) return false
  // Redis would look for the hash tag here, and not where the store puts it.
  if (start.includes('{')) {
    throw new Error(
      `hino: \`${start}\`, which begins the keys, has a \`{\` that begins no hash tag. On a Redis ` +
        'Cluster write one as `{shop}:`, or none, in a prefix and in the name of a queue.',
    )
  }
  return true
}

/** @internal A name as a hash tag: keys that differ only outside of it are on one node. */
export const hashTag = (name: string): string =>
  // Never empty, which would be no hash tag, whatever the name is.
  `{k:${name}}`

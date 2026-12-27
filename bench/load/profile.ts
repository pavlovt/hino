// Says whose code the time of a CPU profile went to, by the path of the file.

interface ProfileNode {
  id: number
  callFrame: { functionName: string; url: string; lineNumber: number }
  children?: number[]
}
export interface CpuProfile {
  nodes: ProfileNode[]
  samples: number[]
  timeDeltas: number[]
}

/** The first that fits wins. A package is matched by its folder in `node_modules`. */
export type Groups = Array<{ name: string; path?: RegExp; packages?: RegExp }>

export interface ProfileShares {
  /** Percent of the time in which the process did something, the largest first. */
  groups: Array<{ name: string; share: number }>
  /** The functions with the most time of their own. */
  functions: Array<{ name: string; at: string; group: string; share: number }>
}

const PROFILER = '(profiler)'

/** `(garbage collector)` and `(program)`, V8's own names, stay as they are. Idle time and the profiler's own are left out. */
export function sharesOf(profile: CpuProfile, groups: Groups, top = 10): ProfileShares {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]))
  const parents = new Map(
    profile.nodes.flatMap(({ id, children = [] }) => children.map((child) => [child, id])),
  )
  const names = new Map<number, string>()

  const nameOf = (id: number): string => {
    const known = names.get(id)
    if (known) return known
    const { functionName, url } = nodes.get(id)!.callFrame
    const parent = parents.get(id)
    let name: string
    if (/^\((?!anonymous)/.test(functionName)) name = functionName
    else if (url === 'node:inspector') name = PROFILER
    else if (url) name = groupOf(url)
    // V8's built-in functions have no file. `JSON.parse` is the work of who calls it.
    else
      name =
        parent === undefined || nodes.get(parent)!.callFrame.functionName === '(root)'
          ? 'other'
          : nameOf(parent)
    names.set(id, name)
    return name
  }
  const groupOf = (url: string): string => {
    if (url.startsWith('node:')) return 'node'
    const path = decodeURIComponent(url).replaceAll('\\', '/')
    // With pnpm the last `node_modules` is the package; the ones before are folders of the store.
    const inside = path.split('/node_modules/').slice(1).at(-1)
    const [first = '', second] = inside?.split('/') ?? []
    const name = first.startsWith('@') ? `${first}/${second}` : first
    const group = groups.find(({ path: own, packages }) => (inside ? packages?.test(name) : own?.test(path)))
    return group?.name ?? (inside ? name : 'other')
  }

  const byGroup = new Map<string, number>()
  const byFunction = new Map<string, { name: string; at: string; group: string; time: number }>()
  let total = 0
  profile.samples.forEach((id, i) => {
    const time = Math.max(0, profile.timeDeltas[i] ?? 0)
    const group = nameOf(id)
    if (group === '(idle)' || group === PROFILER) return
    total += time
    byGroup.set(group, (byGroup.get(group) ?? 0) + time)
    const { functionName, url, lineNumber } = nodes.get(id)!.callFrame
    const file = decodeURIComponent(url).replaceAll('\\', '/').split('/node_modules/').at(-1)!
    const at = url ? `${file.replace(/^file:\/\/\//, '')}:${lineNumber + 1}` : group
    const key = `${functionName} ${at}`
    const entry = byFunction.get(key) ?? { name: functionName || '(anonymous)', at, group, time: 0 }
    entry.time += time
    byFunction.set(key, entry)
  })
  const share = (time: number) => (total ? (time / total) * 100 : 0)
  return {
    groups: [...byGroup]
      .map(([name, time]) => ({ name, share: share(time) }))
      .sort((a, b) => b.share - a.share),
    functions: [...byFunction.values()]
      .filter(({ name }) => !name.startsWith('(') || name === '(anonymous)')
      .sort((a, b) => b.time - a.time)
      .slice(0, top)
      .map(({ name, at, group, time }) => ({ name, at, group, share: share(time) })),
  }
}

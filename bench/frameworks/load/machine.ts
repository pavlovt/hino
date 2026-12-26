import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { cpus, platform, release, totalmem } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { folder, root } from '../contract/variants.js'
import type { Cores } from './cores.js'

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()

/** What the numbers depend on. A run is only continued with the same. */
export function codeOf() {
  // Not the report, nor texts: a run stays valid when they change.
  const files = git(
    'ls-files',
    '-co',
    '--exclude-standard',
    'src',
    'bench/load',
    'bench/orders',
    'bench/frameworks',
  )
    .split('\n')
    .filter((file) => !/^bench\/frameworks\/report\/|\.md$|\/variant\.json$/.test(file))
    .sort()
  const hash = createHash('sha256')
  // With the line ends of Git, so that Windows and Linux agree.
  for (const file of new Set(files)) {
    hash.update(`${file}\n${readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')}`)
  }
  return {
    commit: git('rev-parse', '--short', 'HEAD'),
    /** Something that runs is not in the commit. */
    changed: git('status', '--porcelain', '--', 'src', 'bench') !== '',
    code: hash.digest('hex').slice(0, 16),
  }
}

export const machine = ({ masks, hybrid }: Cores) => ({
  cpu: cpus()[0]?.model.trim() ?? 'unknown',
  cores: cpus().length,
  ...(masks && { masks }),
  hybrid,
  memory: totalmem(),
  system: `${platform()} ${release()}`,
  node: process.version,
})

/** Percent of all cores that are at work while we do nothing. */
export async function busyNow(time = 3000): Promise<number> {
  const read = () => {
    const times = cpus().map((cpu) => cpu.times)
    const idle = times.reduce((sum, time) => sum + time.idle, 0)
    return {
      idle,
      all: times.reduce((sum, { user, nice, sys, irq, idle }) => sum + user + nice + sys + irq + idle, 0),
    }
  }
  const before = read()
  await wait(time)
  const after = read()
  return 100 * (1 - (after.idle - before.idle) / (after.all - before.all))
}

const manifest = (path: string) => JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))

/** The versions of the packages of a variant, as they are installed. */
export function versionsOf(packages: string[]): Record<string, string> {
  return Object.fromEntries(
    packages.map((name) => [name, manifest(join(folder, 'node_modules', name)).version]),
  )
}

/**
 * What these packages and all that they depend on take, once each. Read from what is installed, so
 * with the versions of the lockfile. npm and pnpm install a peer that is not optional too, so it counts. Zod is
 * the same for all, and not in it.
 */
export function sizeOf(packages: string[]): { bytes: number; packages: number } {
  const seen = new Set<string>()
  const visit = (name: string, from: string, optional = false): void => {
    let at: string | undefined
    for (const place of createRequire(join(from, 'package.json')).resolve.paths(name) ?? []) {
      try {
        at = realpathSync(join(place, name))
        break
      } catch {}
    }
    if (!at) {
      if (optional) return // not for this system
      throw new Error(`${name} is not installed, and ${from} needs it`)
    }
    if (seen.has(at)) return
    seen.add(at)
    const {
      dependencies = {},
      optionalDependencies = {},
      peerDependencies = {},
      peerDependenciesMeta = {},
    } = manifest(at)
    for (const peer of Object.keys(peerDependencies)) {
      if (peer !== 'zod' && !peerDependenciesMeta[peer]?.optional) visit(peer, at)
    }
    for (const dependency of Object.keys({ ...dependencies, ...optionalDependencies })) {
      visit(dependency, at, dependency in optionalDependencies)
    }
  }
  for (const name of packages) visit(name, folder)
  const bytes = (path: string): number =>
    readdirSync(path, { withFileTypes: true }).reduce((sum, entry) => {
      if (entry.name === 'node_modules') return sum
      const file = join(path, entry.name)
      return sum + (entry.isDirectory() ? bytes(file) : statSync(file).size)
    }, 0)
  return { bytes: [...seen].reduce((sum, path) => sum + bytes(path), 0), packages: seen.size }
}

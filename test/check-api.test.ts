// `pnpm check:api` against a package of two entries in a git repository of its own. Its declarations are
// written by hand: the script reads what a build leaves.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../scripts/check-api.mjs', import.meta.url))

const manifest = JSON.stringify({
  name: 'lib',
  exports: {
    '.': { types: './dist/index.d.ts' },
    './extra': { types: './dist/extra/index.d.ts' },
  },
})

const index = `import type { Shape } from './shape.js';
export * from './options.js';
/** Reads one. */
export declare class Reader {
    private cache;
    read(name: string): Shape;
}
`
const options = `export interface Options {
    name?: string;
}
export type Mode = 'a' | 'b';
`
const shape = `export interface Shape {
    size: number;
}
`
const extra = `export declare function extra(): void;
`
const released = `# Changelog

## 1.0.0

Added:

- The first release, with \`Options\`.
`
/** A changelog with a section of the next version above the released one. */
const next = (section: string) => released.replace('## 1.0.0', `## Unreleased\n\n${section}\n\n## 1.0.0`)

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
})

function setup({ tag = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hino-api-'))
  folders.push(root)
  // The test may itself run inside a git hook, which points git at another repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  const git = (...command: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...command],
      { cwd: root, env, stdio: 'pipe' },
    )
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [script, '--root', root, ...args], { env, encoding: 'utf8' })
    return { code: result.status, out: `${result.stdout}${result.stderr}` }
  }
  write('package.json', manifest)
  write('dist/index.d.ts', index)
  write('dist/options.d.ts', options)
  write('dist/shape.d.ts', shape)
  write('dist/extra/index.d.ts', extra)
  write('CHANGELOG.md', released)
  expect(run('--update').code).toBe(0)
  git('init', '-q')
  git('add', '-A')
  git('commit', '-qm', 'first')
  if (tag) git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0')
  const commit = () => {
    git('add', '-A')
    git('commit', '-qm', 'change')
  }
  return { root, write, run, commit }
}

describe('check:api', { timeout: 60_000 }, () => {
  it('writes what an entry exports and the types it names, without comments and private members', () => {
    const { root, run } = setup()
    const report = readFileSync(join(root, 'api/lib.d.ts'), 'utf8')
    expect(report).toContain('// export Reader\ndeclare class Reader {\n    read(name: string): Shape;\n}\n')
    expect(report).toContain('// internal Shape\ninterface Shape {')
    expect(report).not.toContain('Reads one')
    expect(run()).toMatchObject({ code: 0 })
  })

  it('takes comments, private members and line endings for no change', () => {
    const { write, run } = setup()
    const edited = index.replace('/** Reads one. */\n', '').replace('private cache;', 'private other;')
    write('dist/index.d.ts', edited.replaceAll('\n', '\r\n'))
    expect(run()).toMatchObject({ code: 0 })
  })

  it('fails on a changed type, until the record and the changelog have it', () => {
    const { write, run, commit } = setup()
    write('dist/options.d.ts', options.replace("'a' | 'b'", "'a'"))

    const stale = run()
    expect(stale.code).toBe(1)
    expect(stale.out).toContain('lib: changed `Mode`')
    expect(stale.out).toContain('pnpm api:update')

    // The record alone does not do it.
    run('--update')
    commit()
    const unlogged = run()
    expect(unlogged.code).toBe(1)
    expect(unlogged.out).toContain('a line under "Changed:" or "Removed:" that names `Mode`')

    // Not a line that says it was added, nor one that names something else.
    write('CHANGELOG.md', next('Added:\n\n- `Mode`.\n\nChanged:\n\n- `ModeX` and `Options.Mode2`.'))
    expect(run().code).toBe(1)

    write('CHANGELOG.md', next('Changed:\n\n- A mode is one of fewer:\n  `Mode` has no `b`.'))
    expect(run()).toMatchObject({ code: 0 })
  })

  it('takes any new line for what is only added', () => {
    const { write, run } = setup()
    write('dist/options.d.ts', `${options.replace('name?: string;', 'name?: string;\n    size?: number;')}`)
    run('--update')
    const unlogged = run()
    expect(unlogged.code).toBe(1)
    expect(unlogged.out).toContain('lib: changed `Options`: a line under "Added:"')

    write('CHANGELOG.md', next('Added:\n\n- A size.'))
    expect(run()).toMatchObject({ code: 0 })
  })

  it('takes a member that an implementer now has to write for a change', () => {
    const { write, run } = setup()
    write('dist/options.d.ts', options.replace('name?: string;', 'name?: string;\n    size: number;'))
    run('--update')
    write('CHANGELOG.md', next('Added:\n\n- A size.'))
    expect(run().out).toContain('names `Options`')
  })

  it('asks for the name of an export that is gone', () => {
    const { write, run } = setup()
    write('dist/options.d.ts', options.replace("export type Mode = 'a' | 'b';\n", ''))
    run('--update')
    write('CHANGELOG.md', next('Added:\n\n- Something.'))
    expect(run().out).toContain('lib: removed `Mode`')

    write('CHANGELOG.md', next('Removed:\n\n- `Mode`.'))
    expect(run()).toMatchObject({ code: 0 })
  })

  it('follows a type that no entry exports, which a line may name by an export that uses it', () => {
    const { write, run } = setup()
    write('dist/shape.d.ts', shape.replace('size: number', 'size: string'))
    run('--update')
    expect(run().out).toContain('changed internal `Shape`')

    write('CHANGELOG.md', next('Changed:\n\n- `Reader` gives the size as a string.'))
    expect(run()).toMatchObject({ code: 0 })
  })

  it('asks for the name of an entry that is gone', () => {
    const { write, run, root } = setup()
    write('package.json', manifest.replace(/,"\.\/extra":\{[^}]*\}/, ''))
    run('--update')
    expect(() => readFileSync(join(root, 'api/extra.d.ts'))).toThrow('ENOENT')
    expect(run().out).toContain('lib/extra: the entry was removed')

    write('CHANGELOG.md', next('Removed:\n\n- The entry `lib/extra`.'))
    expect(run()).toMatchObject({ code: 0 })
  })

  it('compares a release commit with the release before it', () => {
    const { write, run, commit, root } = setup()
    write('dist/options.d.ts', options.replace("'a' | 'b'", "'a'"))
    run('--update')
    commit()
    execFileSync('git', ['tag', 'v1.1.0'], { cwd: root })
    expect(run().out).toContain('since v1.0.0')
  })

  it('compares with the commit that added the record when no release has it', () => {
    const { write, run, commit } = setup({ tag: false })
    write('dist/options.d.ts', options.replace("'a' | 'b'", "'a'"))
    run('--update')
    commit()
    expect(run().out).toContain('names `Mode`')
  })
})

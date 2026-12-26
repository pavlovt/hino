import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, describe, expect, test } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const starter = join(root, 'packages/create-hinojs')
const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'))
const run = promisify(execFile)

/** Runs the starter as `pnpm create hinojs <folder>` would. */
async function create(args: string[], cwd: string, agent = 'pnpm/12.0.0 node/v26.0.0') {
  // On Windows the name of a variable has no case, so the one of this test run is taken out first.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'npm_config_user_agent'),
  )
  try {
    const { stdout, stderr } = await run(process.execPath, [join(starter, 'index.js'), ...args], {
      cwd,
      env: { ...env, npm_config_user_agent: agent },
    })
    return { code: 0, stdout, stderr }
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string }
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr }
  }
}

describe('create-hinojs', () => {
  const folders: string[] = []
  const scratch = async () => {
    const folder = await mkdtemp(join(tmpdir(), 'create-hinojs-'))
    folders.push(folder)
    return folder
  }
  afterAll(async () => {
    for (const folder of folders) await rm(folder, { recursive: true, force: true })
  })

  test('copies the template, names the project after the folder and asks for this version of Hino', async () => {
    const cwd = await scratch()
    const result = await create(['My App'], cwd)
    expect(result).toMatchObject({ code: 0, stderr: '' })
    expect(result.stdout).toContain(process.platform === 'win32' ? 'cd "My App"' : "cd 'My App'")
    expect(result.stdout).toContain('pnpm install')
    expect(result.stdout).toContain('pnpm dev')

    const project = join(cwd, 'My App')
    expect((await readdir(project)).sort()).toEqual([
      '.gitignore',
      'AGENTS.md',
      'CLAUDE.md',
      'README.md',
      'package.json',
      'pnpm-workspace.yaml',
      'src',
      'tsconfig.build.json',
      'tsconfig.json',
      'vitest.config.ts',
    ])
    expect((await readdir(join(project, 'src'))).sort()).toEqual([
      'app.test.ts',
      'app.ts',
      'greeting.service.ts',
      'hello.controller.ts',
      'main.ts',
      'task.ts',
    ])
    const manifest = await json(join(project, 'package.json'))
    const { version } = await json(join(root, 'package.json'))
    expect(manifest.name).toBe('my-app')
    expect(manifest.dependencies.hinojs).toBe(`^${version}`)
    expect(await readFile(join(project, '.gitignore'), 'utf8')).toContain('node_modules/')
  })

  test('says the commands of the package manager that ran it', async () => {
    const cwd = await scratch()
    const result = await create(['app'], cwd, 'npm/11.0.0 node/v26.0.0')
    expect(result.stdout).toContain('npm install')
    expect(result.stdout).toContain('npm run dev')
  })

  test('refuses a folder that is not empty, and says how it is used when no folder is given', async () => {
    const cwd = await scratch()
    await writeFile(join(cwd, 'notes.txt'), 'mine')
    const taken = await create(['.'], cwd)
    expect(taken.code).toBe(1)
    expect(taken.stderr).toContain('is not empty')
    expect(await readdir(cwd)).toEqual(['notes.txt'])

    const none = await create([], cwd)
    expect(none.code).toBe(1)
    expect(none.stderr).toContain('Usage: create-hinojs <folder>')
    expect(await create(['--help'], cwd)).toMatchObject({ code: 0, stderr: '' })
  })

  test('says in one line that the folder is a file', async () => {
    const cwd = await scratch()
    await writeFile(join(cwd, 'notes.txt'), 'mine')
    const result = await create(['notes.txt'], cwd)

    expect(result.code).toBe(1)
    expect(result.stderr.trim()).toMatch(
      /^create-hinojs: .*notes\.txt is a file\. Give a new folder, or an empty one\.$/,
    )
    expect(await readFile(join(cwd, 'notes.txt'), 'utf8')).toBe('mine')
  })

  test('has the version of hino, and the template asks for the versions the repository is tested with', async () => {
    const hino = await json(join(root, 'package.json'))
    expect((await json(join(starter, 'package.json'))).version).toBe(hino.version)

    const template = await json(join(starter, 'template/package.json'))
    const tested = { ...hino.devDependencies, ...hino.dependencies }
    for (const [name, range] of Object.entries({ ...template.dependencies, ...template.devDependencies })) {
      if (name === 'hinojs') continue // set when the template is copied
      expect(`${name} ${range}`).toBe(`${name} ${tested[name]}`)
    }
    expect(template.engines).toEqual(hino.engines)
  })

  test("the template's note for coding agents is the one in the getting-started guide", async () => {
    const guide = (await readFile(join(root, 'docs/getting-started.md'), 'utf8')).replace(/\r\n/g, '\n')
    const hint = guide.match(/```markdown\n([\s\S]*?)```/)![1]!
    const note = (await readFile(join(starter, 'template/AGENTS.md'), 'utf8')).replace(/\r\n/g, '\n')
    expect(note).toContain(hint)
  })
})

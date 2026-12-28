#!/usr/bin/env node
// Copies the template in ./template to a new folder: `pnpm create hinojs my-app`.
// A template only: it asks nothing and generates nothing.
import { existsSync, readFileSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const usage = `Usage: create-hinojs <folder>

Copies a small Hino project to <folder>: a controller, a service and a test, with
TypeScript and Vitest set up for standard decorators. The folder must be empty or new.`

/** The folder's name as a package name: lower case, and only what npm allows. */
function packageName(folder) {
  const name = basename(folder)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+/, '')
    .slice(0, 214) // npm's longest name
    .replace(/[._-]+$/, '')
  // The two names that npm keeps to itself.
  return name && name !== 'node_modules' && name !== 'favicon.ico' ? name : 'hino-app'
}

/** The folder of the pnpm workspace that `folder` is in: one that lists packages, so a monorepo. */
function workspaceAbove(folder) {
  for (let at = dirname(folder); ; at = dirname(at)) {
    const file = join(at, 'pnpm-workspace.yaml')
    // The nearest file is the one that pnpm reads.
    if (existsSync(file)) return /^packages:/m.test(readFileSync(file, 'utf8')) ? at : undefined
    if (dirname(at) === at) return
  }
}

/** The commands of the package manager that ran this, so that the next steps can be pasted. */
function commands() {
  const agent = process.env.npm_config_user_agent ?? ''
  const manager = ['pnpm', 'yarn', 'bun'].find((name) => agent.startsWith(name)) ?? 'npm'
  return { install: `${manager} install`, run: manager === 'npm' ? 'npm run' : manager }
}

/** A path that a shell takes as one word: `&` or `(` in a name would be read as its own. */
function quoted(path) {
  // In a POSIX shell nothing is read inside of single quotes. cmd knows none, but PowerShell reads `$` and
  // a backtick inside of double ones.
  if (process.platform !== 'win32') return `'${path.replaceAll("'", "'\\''")}'`
  return /[$`]/.test(path) ? `'${path.replaceAll("'", "''")}'` : `"${path}"`
}

async function main() {
  const [target, ...rest] = process.argv.slice(2)
  if (target === '--help' || target === '-h') {
    console.log(usage)
    return 0
  }
  if (!target || target.startsWith('-') || rest.length > 0) {
    console.error(usage)
    return 1
  }
  const folder = resolve(target)
  let existing = []
  try {
    existing = await readdir(folder)
  } catch (error) {
    // A folder that is not there yet is what is expected. Anything else is in the way.
    if (error.code !== 'ENOENT') {
      console.error(
        error.code === 'ENOTDIR'
          ? `create-hinojs: ${folder} is a file. Give a new folder, or an empty one.`
          : `create-hinojs: ${folder} cannot be read: ${error.message}`,
      )
      return 1
    }
  }
  if (existing.length > 0) {
    console.error(`create-hinojs: ${folder} is not empty. Give a new folder, or an empty one.`)
    return 1
  }

  await mkdir(folder, { recursive: true })
  await cp(join(here, 'template'), folder, { recursive: true })
  // npm leaves a file named .gitignore out of a published package, so the template has it under another name.
  await rename(join(folder, '_gitignore'), join(folder, '.gitignore'))

  // The template's pnpm-workspace.yaml is for a project of its own that pnpm installs. Inside a monorepo
  // it would take the project out of it, and another package manager does not read it.
  const workspace = workspaceAbove(folder)
  if (workspace || /^(npm|yarn|bun)\//.test(process.env.npm_config_user_agent ?? '')) {
    await rm(join(folder, 'pnpm-workspace.yaml'))
  }

  // The project gets the folder's name, and the version of Hino that this template was written for.
  const own = JSON.parse(await readFile(join(here, 'package.json'), 'utf8'))
  const manifestPath = join(folder, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.name = packageName(folder)
  manifest.dependencies.hinojs = `^${own.version}`
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

  const { install, run } = commands()
  const from = relative(process.cwd(), folder) || '.'
  // `cd -x` reads the name as an option.
  const shown = from.startsWith('-') ? `./${from}` : from
  console.log(`A Hino project is in ${folder}

  cd ${/^[\w./\\:-]+$/.test(shown) ? shown : quoted(shown)}
  ${install}
  ${run} dev      start it on http://localhost:3000, and restart on a change
  ${run} test     run the tests

Then try http://localhost:3000/hello/Ada. README.md in the folder says what each file is.`)
  if (workspace) {
    console.log(`
The folder is inside the pnpm workspace of ${workspace}. If its \`packages\` do not cover
the folder, add it there, and \`esbuild: false\` to its \`allowBuilds\`.`)
  }
  return 0
}

process.exitCode = await main().catch((error) => {
  // One line, not a stack: a folder that cannot be written is not a bug of this program.
  console.error(`create-hinojs: ${error.message}`)
  return 1
})

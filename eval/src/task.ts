// A task: eval/tasks/NN-name/ with prompt.md, solution.ts and hidden.test.ts.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Hidden } from './hidden.js'

export const REPO = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '')
export const TASKS = join(REPO, 'eval/tasks')

export interface Task {
  id: string
  prompt: string
  solution: string
  hidden: Hidden
}

export const taskIds = (only?: string) =>
  readdirSync(TASKS, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && (!only || only.split(',').some((part) => entry.name.includes(part))),
    )
    .map((entry) => entry.name)
    .sort()

const text = (id: string, file: string) =>
  readFileSync(join(TASKS, id, file), 'utf8').replaceAll('\r\n', '\n')

export const load = (id: string, file: string) => import(pathToFileURL(join(TASKS, id, file)).href)

export async function readTask(id: string): Promise<Task> {
  const { default: hidden } = await load(id, 'hidden.test.ts')
  return { id, prompt: text(id, 'prompt.md').trim(), solution: text(id, 'solution.ts'), hidden }
}

export async function readTasks(only?: string): Promise<Task[]> {
  const tasks = await Promise.all(taskIds(only).map(readTask))
  if (!tasks.length) throw new Error(`no task has \`${only}\` in its name`)
  return tasks
}

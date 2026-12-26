// The verdict on a program. What goes back to the model is what a developer would see without the
// hidden tests: the compiler's errors, and why the app does not start.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Container, LIMITS } from './docker.js'
import { known, runTest, type Start, StartError } from './hidden.js'
import { localStart } from './local.js'
import { load, type Task } from './task.js'

export type Outcome =
  | 'passed'
  /** TypeScript refuses the file. Its errors go back. */
  | 'compile_error'
  /** The file cannot be used: no `build`, or it does not return an app. Goes back. */
  | 'interface_error'
  /** `build` threw: Hino, or the program, says why. Goes back. */
  | 'boot_error'
  /** Never sent back. */
  | 'tests_failed'
  | 'timeout'
  | 'crash'

export interface Verdict {
  outcome: Outcome
  /** `TS2345`, for the count of the most frequent ones. */
  codes: string[]
  /** Failed tests, or the text of a crash. For the results only. */
  notes: string[]
  /** For the model, when there is something it may know. */
  feedback?: string
}

const MAX_FEEDBACK = 8_000
const cut = (text: string) => (text.length > MAX_FEEDBACK ? `${text.slice(0, MAX_FEEDBACK)}\n[cut]` : text)

/** Starts the app once and runs every hidden test, each against an app of its own. */
export async function runHidden(task: Task, start: Start, testTimeout = 20_000): Promise<Verdict> {
  try {
    const app = await start(task.hidden.deps?.() ?? {}, known(task.hidden.env))
    await app.close()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const kind = error instanceof StartError ? error.kind : 'ended'
    if (kind === 'ended') return { outcome: 'crash', codes: [], notes: [message] }
    return {
      outcome: kind === 'boot' ? 'boot_error' : 'interface_error',
      codes: [],
      notes: [message],
      feedback: cut(
        kind === 'boot'
          ? `The app did not start. \`build\` failed with:\n\n${message}`
          : `app.ts cannot be used:\n\n${message}`,
      ),
    }
  }
  const failed: string[] = []
  for (const name of Object.keys(task.hidden.tests)) {
    const { failure } = await runTest(task.hidden, name, start, testTimeout)
    if (failure !== undefined) failed.push(`${name}: ${failure.slice(0, 1_000)}`)
  }
  return { outcome: failed.length ? 'tests_failed' : 'passed', codes: [], notes: failed }
}

/** One of our solutions, in this process and against the source of Hino. */
export const gradeSolution = (task: Task) =>
  runHidden(
    task,
    localStart(() => load(task.id, 'solution.ts')),
  )

export type Grade = (program: string, task: Task, folder: string) => Promise<Verdict>

/** An answer, in a container. `folder` gets `app.ts` and is all that the container sees of the host. */
export const gradeIn =
  (image: string, seconds = LIMITS.seconds): Grade =>
  async (program, task, folder) => {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'app.ts'), program)
    const container = new Container(image, resolve(folder), { ...LIMITS, seconds })
    await container.start()
    let timer: NodeJS.Timeout | undefined
    // A little before the container ends by itself, so that this is the reason that is seen.
    const late = new Promise<Verdict>((done) => {
      timer = setTimeout(() => done({ outcome: 'timeout', codes: [], notes: [] }), (seconds - 2) * 1000)
    })
    const work = async (): Promise<Verdict> => {
      const compiled = await container.exec(['node_modules/.bin/tsc', '-p', '.', '--pretty', 'false'], 90_000)
      if (compiled.code !== 0) {
        // Only the answer's own lines: the paths are those of the container.
        const output = compiled.output.replaceAll('answer/app.ts', 'app.ts').trim()
        const codes = [...new Set([...output.matchAll(/error (TS\d+):/g)].map((match) => match[1]!))]
        if (!codes.length) return { outcome: 'crash', codes, notes: [`tsc: ${compiled.code} ${output}`] }
        return {
          outcome: 'compile_error',
          codes,
          notes: [cut(output)],
          feedback: `The TypeScript compiler reported:\n\n${cut(output)}`,
        }
      }
      return runHidden(task, container.launch)
    }
    try {
      return await Promise.race([work(), late])
    } finally {
      clearTimeout(timer)
      await container.stop()
    }
  }

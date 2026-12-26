// A run: each model gets each task, looks pages up, answers, and hears of compile and boot errors
// while there are rounds left.
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ContentBlockParam, MessageParam, Tool } from '@anthropic-ai/sdk/resources/messages'
import { answerFile, type Model, ModelError, type Request } from './api.js'
import { type Arm, type Docs, pageName } from './docs.js'
import type { Grade } from './grade.js'
import { Budget, costOf, NO_USAGE, plus, priceOf, spentIn, type Usage, usageOf, worstCase } from './price.js'
import type { Task } from './task.js'

export interface Settings {
  models: string[]
  docs: Arm
  /** Rounds of feedback after the first attempt. */
  rounds: number
  maxTokens: number
  effort: 'low' | 'medium' | 'high'
  /** For one task, all of its rounds together. */
  maxPages: number
  maxTurns: number
}
export const DEFAULTS: Settings = {
  models: ['claude-sonnet-5-6', 'claude-haiku-5-5'],
  docs: 'guides',
  rounds: 3,
  maxTokens: 32_000,
  effort: 'medium',
  maxPages: 12,
  maxTurns: 20,
}

export interface Attempt {
  /** A verdict, the API's reason to stop (`refusal`, `max_tokens`), `turn_limit` or `api_error`. */
  outcome: string
  codes: string[]
  notes: string[]
  program: string
  /** Calls that this attempt took, those that read pages included. */
  turns: number
  usage: Usage
  cost: number
}
export interface TaskResult {
  model: string
  task: string
  /** False when the API gave no answer: not part of a pass rate. */
  measured: boolean
  passed_first: boolean
  passed: boolean
  /** Every page asked for, in order. `found` is false for a name that does not exist. */
  pages: { name: string; attempt: number; found: boolean }[]
  attempts: Attempt[]
}

export interface Run {
  results: TaskResult[]
  spent: number
  /** Why the run ended before its last task. */
  stopped?: string
}

const MAX_FAILED_CALLS = 3

export function systemPrompt(docs: Docs, settings: Settings): string {
  const lookUp = docs.pages.size
    ? `The index below lists the pages of its documentation, and the tool \`read_page\` gives you one by its name. You may read at most ${settings.maxPages} pages for a task and have at most ${settings.maxTurns} turns, answers included. You can ask for several pages in one turn. In a page, a link to \`cache.md\` is the page \`cache\`.`
    : 'The page below is the only documentation you have.'
  return `You write programs in TypeScript with Hino, a framework that you have not seen before. ${lookUp} Use only what the documentation describes, and do not assume that a feature of another framework exists.

Each task asks for one file, app.ts. Rules for every task:

- It exports \`build\`, an async function that returns the Hino app. It does not listen on a port. \`build\` may be called more than once.
- \`build\` gets one argument, \`deps\`, when the task says what is in it. Functions in \`deps\` are asynchronous and take and return JSON values.
- The app keeps the framework's own logger, which writes to the console.
- It is compiled by TypeScript with \`strict\` and run by Node 24 as an ES module. The packages are \`hinojs\`, \`hono\`, \`zod\`, and what the documentation of a feature says it needs. There is no network.
- Errors are HTTP errors as the framework writes them, with the status that the task names.

Answer with the complete file in one \`\`\`ts code block. Do not write tests.

${docs.prompt}`
}
export const taskPrompt = (task: Task) => task.prompt

const feedbackPrompt = (feedback: string) =>
  `${feedback}\n\nFix the program and answer with the whole file in one \`\`\`ts code block.`

const readPage: Tool = {
  name: 'read_page',
  description: 'Returns one page of the documentation as Markdown.',
  input_schema: {
    type: 'object',
    properties: { name: { type: 'string', description: 'The name of the page, as the index has it' } },
    required: ['name'],
    additionalProperties: false,
  },
}

/** The program in an answer: the last ```ts block, else the last block, else the whole text. */
export function extractProgram(answer: string): string {
  const blocks = [...answer.matchAll(/^[ \t]*```(\w*)[^\n]*\n([\s\S]*?)(?:^[ \t]*```[ \t]*$|(?![\s\S]))/gm)]
  const typescript = blocks.filter(([, language]) => /^(ts|tsx|typescript)$/i.test(language!))
  return (typescript.at(-1) ?? blocks.at(-1))?.[2] ?? answer
}

export function requestFor(
  model: string,
  system: string,
  tools: boolean,
  messages: MessageParam[],
  { maxTokens, effort }: Settings,
): Request {
  return {
    model,
    max_tokens: maxTokens,
    // Kept in the cache for every task; the marker at the top does the same for the conversation.
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    cache_control: { type: 'ephemeral' },
    output_config: { effort },
    ...(tools ? { tools: [readPage] } : {}),
    messages,
  }
}

export const fingerprint = (docs: Docs, tasks: Task[]) =>
  createHash('sha256')
    .update(JSON.stringify([docs.prompt, [...docs.pages], tasks.map(({ id, prompt }) => [id, prompt])]))
    .digest('hex')

export interface Options {
  settings: Settings
  tasks: Task[]
  docs: Docs
  model: Model
  grade: Grade
  maxUsd: number
  out: string
  /** Go on in `out` with what is missing there. */
  resume?: boolean
  /** Tasks at a time. */
  parallel?: number
  print?: (line: string) => void
}

export async function run(options: Options): Promise<Run> {
  const { settings, tasks, docs, model, grade, maxUsd, out, resume, parallel = 2, print = () => {} } = options
  for (const name of settings.models) priceOf(name) // refused before anything is sent
  const files = {
    run: join(out, 'run.json'),
    results: join(out, 'results.jsonl'),
    calls: join(out, 'calls.jsonl'),
  }
  const mark = JSON.stringify(
    { settings, tasks: tasks.map(({ id }) => id), texts: fingerprint(docs, tasks) },
    null,
    2,
  )
  const byKey = new Map<string, TaskResult>()
  const keyOf = (name: string, task: string) => `${name} ${task}`
  let spent = 0
  if (resume) {
    if (!existsSync(files.run)) throw new Error(`${out} has no run to go on with`)
    if (readFileSync(files.run, 'utf8') !== mark) {
      throw new Error(
        `the run in ${out} had other settings, tasks or pages: its results cannot be put together with new ones`,
      )
    }
    for (const line of existsSync(files.results) ? readFileSync(files.results, 'utf8').split('\n') : []) {
      try {
        const result = JSON.parse(line) as TaskResult
        byKey.set(keyOf(result.model, result.task), result)
      } catch {} // the empty last line, or one that was being written when the process was stopped
    }
    spent = existsSync(files.calls) ? spentIn(readFileSync(files.calls, 'utf8')) : 0
  } else {
    if (existsSync(files.run)) throw new Error(`${out} holds a run: name a new folder, or use --resume`)
    mkdirSync(out, { recursive: true })
    writeFileSync(files.run, mark)
  }

  const budget = new Budget(maxUsd, spent, files.calls)
  const system = systemPrompt(docs, settings)
  let stopped: string | undefined
  let failedCalls = 0

  /** `undefined` when the run has to stop before the task is finished. */
  async function oneTask(name: string, task: Task): Promise<TaskResult | undefined> {
    const price = priceOf(name)
    const messages: MessageParam[] = [{ role: 'user', content: taskPrompt(task) }]
    const pages: TaskResult['pages'] = []
    const attempts: Attempt[] = []
    const finish = (measured = true): TaskResult => ({
      model: name,
      task: task.id,
      measured,
      passed_first: attempts[0]?.outcome === 'passed',
      passed: attempts.at(-1)?.outcome === 'passed',
      pages,
      attempts,
    })
    const answers = dirname(answerFile(join(out, 'answers'), { model: name, task: task.id, call: 1 }))
    rmSync(answers, { recursive: true, force: true })
    mkdirSync(answers, { recursive: true })
    let calls = 0
    let written = 0

    for (let round = 0; round <= settings.rounds; round++) {
      const attempt: Attempt = {
        outcome: '',
        codes: [],
        notes: [],
        program: '',
        turns: 0,
        usage: NO_USAGE,
        cost: 0,
      }
      attempts.push(attempt)
      let text: string | undefined
      while (text === undefined) {
        if (calls === settings.maxTurns) {
          attempt.outcome = 'turn_limit'
          return finish()
        }
        const request = requestFor(name, system, docs.pages.size > 0, messages, settings)
        const most = worstCase(price, Buffer.byteLength(JSON.stringify(request)), written, settings.maxTokens)
        const held = await budget.reserve(most, { model: name, task: task.id })
        if (!held) {
          stopped ??= `the limit of $${maxUsd}: $${budget.spent.toFixed(4)} is spent, and the next call could cost $${most.toFixed(4)}`
          return undefined
        }
        calls++
        attempt.turns++
        const key = { model: name, task: task.id, call: calls }
        let message: Awaited<ReturnType<Model['complete']>>
        try {
          message = await model.complete(request, key)
        } catch (error) {
          const kind = error instanceof ModelError ? error.kind : 'lost'
          const cost = kind === 'lost' ? most : 0
          held.settle(cost, { failed: kind })
          const reason = error instanceof Error ? error.message : String(error)
          print(`${name} ${task.id}: ${reason}`)
          if (kind === 'fatal') {
            stopped ??= reason
            return undefined
          }
          attempt.outcome = 'api_error'
          attempt.notes.push(reason)
          attempt.cost += cost
          return finish(false)
        }
        const usage = usageOf(message.usage)
        const cost = costOf(price, usage)
        held.settle(cost, { usage, stop: message.stop_reason })
        writeFileSync(answerFile(join(out, 'answers'), key), JSON.stringify(message, null, 1))
        written += usage.output
        attempt.usage = plus(attempt.usage, usage)
        attempt.cost += cost

        // Before the content is read: a refusal or a cut answer has none that counts.
        if (message.stop_reason !== 'end_turn' && message.stop_reason !== 'tool_use') {
          attempt.outcome = message.stop_reason ?? 'no_stop_reason'
          return finish()
        }
        messages.push({ role: 'assistant', content: message.content })
        // It may say `tool_use` and ask for nothing: then its text is the answer.
        if (!message.content.some((block) => block.type === 'tool_use')) {
          text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('')
          break
        }
        const results: ContentBlockParam[] = []
        for (const block of message.content) {
          if (block.type !== 'tool_use') continue
          const page = pageName(String((block.input as { name?: unknown } | null)?.name ?? ''))
          const read = pages.filter(({ found }) => found).length
          const content = read < settings.maxPages ? docs.pages.get(page) : undefined
          if (read < settings.maxPages)
            pages.push({ name: page, attempt: round + 1, found: content !== undefined })
          results.push({
            type: 'tool_result',
            tool_use_id: block.id,
            ...(content === undefined
              ? {
                  is_error: true,
                  content:
                    read < settings.maxPages
                      ? `There is no page \`${page}\`. The index has the names.`
                      : `You have read ${settings.maxPages} pages, which is the most for a task. Answer with what you know.`,
                }
              : { content }),
          })
        }
        if (calls === settings.maxTurns - 1) {
          results.push({ type: 'text', text: 'You have one turn left: answer with the file now.' })
        }
        messages.push({ role: 'user', content: results })
      }

      attempt.program = extractProgram(text)
      const folder = join(out, 'work', name, task.id, String(round + 1))
      const verdict = await grade(attempt.program, task, folder)
      attempt.outcome = verdict.outcome
      attempt.codes = verdict.codes
      attempt.notes = verdict.notes
      if (verdict.feedback === undefined) break
      messages.push({ role: 'user', content: feedbackPrompt(verdict.feedback) })
    }
    return finish()
  }

  const todo = settings.models.flatMap((name) => tasks.map((task) => ({ name, task })))
  const left = todo.filter(({ name, task }) => !byKey.get(keyOf(name, task.id))?.measured)
  async function worker() {
    for (let next = left.shift(); next && stopped === undefined; next = left.shift()) {
      const { name, task } = next
      let result: TaskResult | undefined
      try {
        result = await oneTask(name, task)
      } catch (error) {
        // The grader or the disk, and not the model: nothing is said about the task.
        stopped ??= `${task.id} could not be graded: ${(error as Error).message}`
      }
      if (!result) return
      appendFileSync(files.results, `${JSON.stringify(result)}\n`)
      byKey.set(keyOf(name, task.id), result)
      const pages = result.pages.map((page) => (page.found ? page.name : `${page.name}?`)).join(' ')
      print(
        `${name} ${task.id}: ${result.attempts.map(({ outcome }) => outcome).join(', ')} ($${budget.spent.toFixed(4)} spent) ${pages}`,
      )
      failedCalls = result.measured ? 0 : failedCalls + 1
      if (failedCalls === MAX_FAILED_CALLS) stopped ??= `${MAX_FAILED_CALLS} tasks in a row got no answer`
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, parallel) }, worker))
  const results = todo.flatMap(({ name, task }) => byKey.get(keyOf(name, task.id)) ?? [])
  return { results, spent: budget.spent, ...(stopped === undefined ? {} : { stopped }) }
}

// pnpm eval verify | run. See eval/README.md.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Claude, KEY_VARIABLE, Replay } from './api.js'
import { dockerRuns, ensureImage } from './docker.js'
import { ARMS, type Arm, readDocs } from './docs.js'
import { gradeIn, gradeSolution } from './grade.js'
import { priceOf } from './price.js'
import { dryRun, summary } from './report.js'
import { DEFAULTS, run, type Settings, systemPrompt } from './run.js'
import { readTasks } from './task.js'

const USAGE = `pnpm eval verify [--docker] [--only TEXT]      our solutions pass their hidden tests
pnpm eval run --dry-run [options]             what would be sent, and an estimate; no key, no call
pnpm eval run --max-usd USD --out DIR [options]
pnpm eval run --max-usd USD --resume DIR [options]   go on with what is missing; the limit is for all of it
pnpm eval run --replay DIR/answers --out DIR [options]   grade recorded answers again; no call

  --model NAME      again for another; default ${DEFAULTS.models.join(' and ')}
  --docs ${ARMS.join('|')}   default ${DEFAULTS.docs}
  --only TEXT       tasks with TEXT in their name; several with commas
  --rounds N        rounds of feedback, default ${DEFAULTS.rounds}
  --parallel N      tasks at a time, 1 to 3, default 2
  --max-pages N, --max-turns N   for one task, default ${DEFAULTS.maxPages} and ${DEFAULTS.maxTurns}
  --max-tokens N    output of one call, default ${DEFAULTS.maxTokens}
  --effort low|medium|high       default ${DEFAULTS.effort}
  --timeout N       seconds for one attempt's container, default 180
  --prompt          with --dry-run, also prints the system prompt`

class UsageError extends Error {}

function number(
  text: string | undefined,
  name: string,
  fallback?: number,
  max = Number.POSITIVE_INFINITY,
): number {
  if (text === undefined && fallback !== undefined) return fallback
  const value = Number(text)
  if (text === undefined || !Number.isFinite(value) || value < 0 || value > max) {
    throw new UsageError(`${name} needs a number${Number.isFinite(max) ? ` up to ${max}` : ''}`)
  }
  return value
}

const print = (line: string) => console.error(line)

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      ...{
        docker: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        prompt: { type: 'boolean' },
        help: { type: 'boolean' },
      },
      ...{ model: { type: 'string', multiple: true }, docs: { type: 'string' }, only: { type: 'string' } },
      ...{
        'max-usd': { type: 'string' },
        out: { type: 'string' },
        resume: { type: 'string' },
        replay: { type: 'string' },
      },
      ...{
        rounds: { type: 'string' },
        parallel: { type: 'string' },
        timeout: { type: 'string' },
        effort: { type: 'string' },
      },
      ...{
        'max-pages': { type: 'string' },
        'max-turns': { type: 'string' },
        'max-tokens': { type: 'string' },
      },
    },
  })
  const command = positionals[0]
  if (values.help || positionals.length !== 1 || (command !== 'verify' && command !== 'run')) {
    console.log(USAGE)
    process.exitCode = values.help ? 0 : 1
    return
  }
  const needDocker = () => {
    if (!dockerRuns())
      throw new UsageError('Docker with Linux containers is not running, and answers run nowhere else')
    return ensureImage(print)
  }
  const tasks = await readTasks(values.only)
  const seconds = number(values.timeout, '--timeout', 180)

  if (command === 'verify') {
    const grade = values.docker ? gradeIn(needDocker(), seconds) : undefined
    const folder = mkdtempSync(join(tmpdir(), 'hino-eval-'))
    let failed = 0
    for (const task of tasks) {
      const started = Date.now()
      const verdict = await (grade ? grade(task.solution, task, join(folder, task.id)) : gradeSolution(task))
      if (verdict.outcome !== 'passed') failed++
      console.log(`${verdict.outcome === 'passed' ? 'ok  ' : 'FAIL'} ${task.id} (${Date.now() - started} ms)`)
      if (verdict.outcome !== 'passed') console.log(`  ${verdict.outcome}\n  ${verdict.notes.join('\n  ')}`)
    }
    rmSync(folder, { recursive: true, force: true })
    console.log(`${tasks.length - failed} of ${tasks.length} solutions pass`)
    process.exitCode = failed ? 1 : 0
    return
  }

  const docsArm = (values.docs ?? DEFAULTS.docs) as Arm
  if (!ARMS.includes(docsArm)) throw new UsageError(`--docs is one of ${ARMS.join(', ')}`)
  const effort = (values.effort ?? DEFAULTS.effort) as Settings['effort']
  if (!['low', 'medium', 'high'].includes(effort)) throw new UsageError('--effort is low, medium or high')
  const settings: Settings = {
    models: values.model ?? DEFAULTS.models,
    docs: docsArm,
    rounds: number(values.rounds, '--rounds', DEFAULTS.rounds),
    maxTokens: number(values['max-tokens'], '--max-tokens', DEFAULTS.maxTokens),
    effort,
    maxPages: number(values['max-pages'], '--max-pages', DEFAULTS.maxPages),
    maxTurns: number(values['max-turns'], '--max-turns', DEFAULTS.maxTurns),
  }
  for (const model of settings.models) priceOf(model)
  const docs = await readDocs(docsArm)
  if (values['dry-run']) {
    console.log(dryRun(tasks, docs, settings))
    if (values.prompt) console.log(systemPrompt(docs, settings))
    return
  }

  const out = values.resume ?? values.out
  if (!out || (values.resume && values.out))
    throw new UsageError('give --out DIR for a new run, or --resume DIR')
  if (values.resume && values.replay) throw new UsageError('--replay grades everything: give it a new --out')
  if (values.replay && !existsSync(values.replay)) throw new UsageError(`there is no folder ${values.replay}`)
  const maxUsd = values.replay ? Number.POSITIVE_INFINITY : number(values['max-usd'], '--max-usd')
  const parallel = Math.max(1, number(values.parallel, '--parallel', 2, 3))
  const key = process.env[KEY_VARIABLE]
  // Read once and gone, so that no child process can have it.
  delete process.env[KEY_VARIABLE]
  if (!values.replay && !key) throw new UsageError(`${KEY_VARIABLE} is not set`)
  const model = values.replay ? new Replay(resolve(values.replay)) : new Claude(key!)
  // Before the first call: an answer that cannot be graded is money for nothing.
  const grade = gradeIn(needDocker(), seconds)
  const result = await run({
    ...{ settings, tasks, docs, model, grade, maxUsd, parallel, print },
    out: resolve(out),
    resume: values.resume !== undefined,
  })
  const text = summary(result, settings, tasks)
  writeFileSync(join(out, 'summary.txt'), text)
  console.log(text)
  process.exitCode = result.stopped === undefined ? 0 : 1
}

main().catch((error) => {
  console.error(
    error instanceof UsageError || error?.code?.startsWith?.('ERR_PARSE_ARGS') ? error.message : error,
  )
  process.exitCode = 1
})

// The summary of a run, and before a run, what it would send and cost.
import type { Docs } from './docs.js'
import { costOf, priceOf } from './price.js'
import { type Run, type Settings, systemPrompt, taskPrompt } from './run.js'
import type { Task } from './task.js'

const count = <T>(items: T[]) => {
  const counts = new Map<T, number>()
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
}
const list = (counts: [string, number][]) => counts.map(([name, n]) => `${name} ${n}`).join(', ')

export function summary(run: Run, settings: Settings, tasks: Task[]): string {
  const out = [`documentation: ${settings.docs}; effort: ${settings.effort}`]
  const hidden = new Map(tasks.map((task) => [task.id, task.hidden]))
  for (const model of settings.models) {
    const all = run.results.filter((result) => result.model === model)
    const measured = all.filter((result) => result.measured)
    const rate = (passed: number, of = measured.length) =>
      of ? `${passed}/${of} (${((100 * passed) / of).toFixed(1)}%)` : '-'
    out.push('', model)
    out.push(`  passed at the first attempt: ${rate(measured.filter((r) => r.passed_first).length)}`)
    out.push(
      `  passed after at most ${settings.rounds} rounds of feedback: ${rate(measured.filter((r) => r.passed).length)}`,
    )
    for (const level of ['easy', 'medium', 'hard'] as const) {
      const some = measured.filter((result) => hidden.get(result.task)?.level === level)
      const passed = (key: 'passed' | 'passed_first') => rate(some.filter((r) => r[key]).length, some.length)
      if (some.length) out.push(`    ${level}: ${passed('passed_first')}, then ${passed('passed')}`)
    }
    if (all.length > measured.length) out.push(`  not measured (API errors): ${all.length - measured.length}`)
    const attempts = all.flatMap((result) => result.attempts)
    out.push(`  cost: $${attempts.reduce((sum, { cost }) => sum + cost, 0).toFixed(4)}`)
    const codes = count(attempts.flatMap((attempt) => attempt.codes)).slice(0, 10)
    if (codes.length) out.push(`  compiler errors (attempts with the code): ${list(codes)}`)
    const starts = attempts.filter(({ outcome }) => outcome === 'boot_error' || outcome === 'interface_error')
    if (starts.length) {
      out.push('  did not start:')
      for (const [note, n] of count(
        starts.map(({ notes }) => notes[0]?.split('\n')[0]?.slice(0, 160) ?? ''),
      ).slice(0, 10)) {
        out.push(`    ${n} x ${note}`)
      }
    }
    if (settings.docs !== 'agents') {
      const read = all.flatMap(({ pages }) => [...new Set(pages.filter((p) => p.found).map((p) => p.name))])
      out.push(`  pages opened (tasks): ${list(count(read)) || 'none'}`)
      const wrong = all.flatMap(({ pages }) => pages.filter((p) => !p.found).map((p) => p.name))
      if (wrong.length) out.push(`  pages asked for that do not exist: ${list(count(wrong))}`)
      const missed = measured.flatMap((result) => {
        const opened = new Set(result.pages.map(({ name }) => name.replace(/^examples\//, '')))
        return (hidden.get(result.task)?.pages ?? []).filter((page) => !opened.has(page))
      })
      if (missed.length)
        out.push(`  guides with what a task needs, not opened (tasks): ${list(count(missed))}`)
    }
    for (const result of measured.filter(({ passed }) => !passed)) {
      const last = result.attempts.at(-1)!
      const opened = [...new Set(result.pages.filter((p) => p.found).map((p) => p.name))].join(' ') || 'none'
      out.push(`  failed: ${result.task} (${last.outcome}); opened: ${opened}`)
      if (last.outcome === 'tests_failed')
        for (const note of last.notes) out.push(`    - ${note.split('\n')[0]!.slice(0, 200)}`)
    }
  }
  out.push('', `total cost: $${run.spent.toFixed(4)}`)
  if (run.stopped !== undefined) out.push(`INCOMPLETE, the run stopped: ${run.stopped}`)
  return `${out.join('\n')}\n`
}

/** Guesses, until a run has measured them. A page is read in one turn with another. */
export const ASSUMED = {
  bytesPerToken: 3.5,
  attempts: 1.4,
  /** Pages a task, by what there is to read. */
  pages: { guides: 4, all: 5, agents: 0 },
  readingTurns: 2,
  /** Output of a turn that asks for pages, and of an answer, thinking included. */
  readingOutput: 400,
  answerOutput: 5_000,
}

export function dryRun(tasks: Task[], docs: Docs, settings: Settings): string {
  const tokens = (bytes: number) => bytes / ASSUMED.bytesPerToken
  const system = systemPrompt(docs, settings)
  const systemTokens = tokens(Buffer.byteLength(system))
  const promptTokens = tokens(
    tasks.reduce((sum, task) => sum + Buffer.byteLength(taskPrompt(task)), 0) / tasks.length,
  )
  // Without the single files of the examples, which are a part of a page that is counted already.
  const listed = [...docs.pages].filter(([name]) => name.split('/').length < 3)
  const sizes = listed.map(([, page]) => Buffer.byteLength(page))
  const pageTokens = sizes.length ? tokens(sizes.reduce((sum, size) => sum + size, 0) / sizes.length) : 0
  const pages = ASSUMED.pages[settings.docs]
  const reading = pages ? ASSUMED.readingTurns : 0
  const out = [
    `dry run: nothing is sent. ${tasks.length} tasks, documentation \`${settings.docs}\``,
    `system prompt ${system.length} characters (about ${systemTokens.toFixed(0)} tokens); ${listed.length} pages of about ${pageTokens.toFixed(0)} tokens on average`,
  ]
  let total = 0
  for (const model of settings.models) {
    const price = priceOf(model)
    // One task: what was sent before is read from the cache, what is new is written to it.
    let cost = 0
    let before = systemTokens
    let fresh = promptTokens
    const call = (output: number, after: number) => {
      cost += costOf(price, { input: 0, cacheWrite: fresh, cacheRead: before, output })
      before += fresh
      fresh = output + after
    }
    for (let turn = 0; turn < reading; turn++) call(ASSUMED.readingOutput, (pages * pageTokens) / reading)
    call(ASSUMED.answerOutput, 300)
    const first = cost
    call(ASSUMED.answerOutput, 300)
    const task = first + (cost - first) * (ASSUMED.attempts - 1)
    const all =
      task * tasks.length + costOf(price, { input: 0, cacheWrite: systemTokens, cacheRead: 0, output: 0 })
    total += all
    out.push(`${model}: about $${all.toFixed(2)} ($${task.toFixed(4)} a task)`)
  }
  out.push(
    `about $${total.toFixed(2)} in all, assuming ${pages} pages in ${reading} turns, ${ASSUMED.attempts} attempts a task, ${ASSUMED.answerOutput} output tokens an answer and ${ASSUMED.readingOutput} a turn that reads, thinking included, and ${ASSUMED.bytesPerToken} bytes a token. Not measured. A real run stops at --max-usd.`,
  )
  return `${out.join('\n')}\n`
}

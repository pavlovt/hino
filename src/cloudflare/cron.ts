import type { App } from '../app.js'

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')

interface Field {
  name: string
  from: number
  to: number
  /** Names that stand for the numbers from `from` on. */
  names?: readonly string[]
  /** What else may stand there, but not in a list: Cloudflare takes these alone. */
  alone?: RegExp
}

// What both read in the same way. Cloudflare's parser is open: https://github.com/cloudflare/saffron
const FIELDS: readonly Field[] = [
  { name: 'minute', from: 0, to: 59 },
  { name: 'hour', from: 0, to: 23 },
  { name: 'day of the month', from: 1, to: 31, alone: /^(l|lw|([1-9]|1\d|2[0-8])w)$/ },
  { name: 'month', from: 1, to: 12, names: MONTHS },
  { name: 'weekday', from: 1, to: 7, names: DAYS, alone: new RegExp(`^(${DAYS.join('|')})(l|#[1-5])$`) },
]

function problemOf(field: Field, part: string, listed: boolean): string | undefined {
  if (part === '*' || field.alone?.test(part)) {
    return listed ? `'${part}' has to stand alone, and not in a list` : undefined
  }
  if (field.name === 'day of the month' && /^(29|30|31)w$/.test(part)) {
    return `'${part}': in a month without that day, Cloudflare may run it on the last Friday, and Node does not run it`
  }
  const [range = '', step, ...more] = part.split('/')
  const [first = '', last, ...rest] = range.split('-')
  const asNumber = (text: string): number => {
    const named = field.names?.indexOf(text) ?? -1
    if (named >= 0) return named + field.from
    return /^\d{1,2}$/.test(text) ? Number(text) : Number.NaN
  }
  const unknown = `'${part}' is not written the same way for Cloudflare and for Node`
  if (more.length > 0 || rest.length > 0) return unknown
  if (step !== undefined) {
    const most = field.to - field.from
    if (!/^[1-9]\d?$/.test(step) || Number(step) > most)
      return `the step of '${part}' is not from 1 to ${most}`
    // `5/15` is an error on Node.
    if (range !== '*' && last === undefined) return unknown
  }
  if (range === '*') return undefined
  // 1 is Sunday for Cloudflare, and Monday for everyone else.
  if (field.names === DAYS && /^\d|-\d/.test(range)) {
    return `'${part}': Cloudflare counts the weekdays from 1 for Sunday, and Node from 1 for Monday. Write names, such as mon-fri`
  }
  const [from, to] = [asNumber(first), asNumber(last ?? first)]
  if (!(from >= field.from && to <= field.to)) return unknown
  if (from > to) {
    const week = field.names === DAYS ? ', and a week begins on sun here: sun,mon-sat for mon-sun' : ''
    return `'${part}' goes backwards${week}`
  }
  return undefined
}

const fieldsOf = (expression: string): string[] => expression.trim().toLowerCase().split(/\s+/)

/**
 * One spelling for what is the same expression to Cloudflare, which may tell the Worker `2-6` where the
 * configuration has `mon-fri`. A `@Cron()` with such numbers is refused, so none is read wrongly here.
 */
export function normal(expression: string): string {
  // `05` and `5` are one number.
  const fields = fieldsOf(expression).map((field) => field.replace(/(?<!\d)0+(?=\d)/g, ''))
  if (fields.length !== 5) return fields.join(' ')
  fields[3] = fields[3]!.replace(/[a-z]{3}/g, (name) => {
    const month = MONTHS.indexOf(name)
    return month < 0 ? name : String(month + 1)
  })
  fields[4] = fields[4]!.replace(/(^|[,-])([1-7])(?!\d)/g, (_, before, day) => before + DAYS[Number(day) - 1])
  return fields.join(' ')
}

/**
 * @internal Throws for a `@Cron()` that Cloudflare would not run, or would run at other times than Node: a
 * job must not move because the app does.
 */
export function checkCron(job: string, expression: string, timezone: string | undefined): void {
  const refuse = (why: string): never => {
    throw new Error(`hino: @Cron('${expression}') of ${job} cannot be a Cron Trigger of Cloudflare: ${why}.`)
  }
  if (timezone !== undefined && !/^(etc\/)?(utc|gmt)$/i.test(timezone)) {
    refuse(
      `it has the time zone ${timezone}, and Cron Triggers are in UTC. Write the time in UTC, or run the ` +
        'job each hour and look at the local time in it',
    )
  }
  const fields = fieldsOf(expression)
  if (fields.length !== 5) refuse('it needs five fields, from the minute to the weekday, and no seconds')
  fields.forEach((field, index) => {
    const parts = field.split(',')
    for (const part of parts) {
      const problem = problemOf(FIELDS[index]!, part, parts.length > 1)
      if (problem) refuse(`${FIELDS[index]!.name}: ${problem}`)
    }
  })
  // Node runs it when either matches. Cloudflare's documentation does not say what it does.
  if (fields[2] !== '*' && fields[4] !== '*') {
    refuse('it has a day of the month and a weekday. Make two jobs of it')
  }
}

/**
 * The Cron Triggers that the `@Cron()` jobs of an app need, sorted, each once. A Worker has them in its
 * configuration too, and Cloudflare calls the Worker for those alone. So compare the two in a test:
 *
 * ```ts
 * const app = await createApp({ ...options, serve: false })
 * expect(wranglerConfig.triggers.crons.toSorted()).toEqual(cronTriggers(app))
 * ```
 *
 * Throws for a job that cannot run on Cloudflare.
 */
export function cronTriggers(app: App): string[] {
  const jobs = app._crons?.() ?? []
  for (const { name, expression, timezone } of jobs) checkCron(name, expression, timezone)
  return [...new Set(jobs.map(({ expression }) => expression.trim().replace(/\s+/g, ' ')))].sort()
}

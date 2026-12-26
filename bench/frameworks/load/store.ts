// The results on the disk: a file for each part, so that a run can be stopped, continued and added to.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Round {
  round: number
  /** When it was measured. */
  date: string
  /** Percent of the computer that other work took just before. */
  busy?: number
  /** Only numbers, with their names. */
  values: Record<string, number>
}
export interface Part {
  group: string
  /** A request, or `process` and `events`. */
  request: string
  variant: string
  kind: string
  rounds: Round[]
  /** What was measured and did not count, and why. */
  discarded: Array<{ round: number; date: string; problems: string[] }>
  /** What belongs to the part and is no number, such as the shares of a profile. */
  extra?: unknown
}
export type Key = Pick<Part, 'group' | 'request' | 'variant' | 'kind'>

export class Store {
  readonly #parts: string

  constructor(readonly folder: string) {
    this.#parts = join(folder, 'parts')
  }

  part(key: Key): Part {
    return this.read<Part>(this.#file(key)) ?? { ...key, rounds: [], discarded: [] }
  }

  has(key: Key, round: number): boolean {
    return this.part(key).rounds.some((entry) => entry.round === round)
  }

  add(key: Key, round: Round, extra?: unknown): void {
    const part = this.part(key)
    part.rounds = [...part.rounds.filter((entry) => entry.round !== round.round), round].sort(
      (a, b) => a.round - b.round,
    )
    if (extra !== undefined) part.extra = extra
    this.write(this.#file(key), part)
  }

  discard(key: Key, round: number, problems: string[]): void {
    const part = this.part(key)
    part.discarded.push({ round, date: new Date().toISOString(), problems })
    this.write(this.#file(key), part)
  }

  /** Forgets one round, and leaves the others. */
  remove(key: Key, round: number): void {
    const part = this.part(key)
    part.rounds = part.rounds.filter((entry) => entry.round !== round)
    this.write(this.#file(key), part)
  }

  /** Forgets what was measured. */
  clear(key: Key): void {
    this.write(this.#file(key), { ...key, rounds: [], discarded: [] } satisfies Part)
  }

  all(): Part[] {
    if (!existsSync(this.#parts)) return []
    return readdirSync(this.#parts)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => this.read<Part>(`parts/${name}`)!)
  }

  read<T>(name: string): T | undefined {
    const file = join(this.folder, name)
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : undefined
  }

  /** The whole file or nothing, also when the run is stopped just now. */
  write(name: string, value: unknown): void {
    const file = join(this.folder, name)
    mkdirSync(this.#parts, { recursive: true }) // only now: a run that is refused leaves nothing
    writeFileSync(`${file}.new`, `${JSON.stringify(value, null, 1)}\n`)
    renameSync(`${file}.new`, file)
  }

  #file({ group, request, variant, kind }: Key): string {
    return `parts/${[group, request, variant, kind].join('--')}.json`
  }
}

export const digest = (text: string | Buffer) => createHash('sha256').update(text).digest('hex').slice(0, 16)

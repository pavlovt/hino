// Where the variants are, and what their `variant.json` says.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Group } from '../shared/run.js'
import type { Topic } from './requests.js'

export interface Description {
  label: string
  /** For a column of a table or a bar of a chart. */
  short: string
  /** The place in tables and charts. */
  order: number
  /** `main`: Zod everywhere. `usual`: the framework's usual way. `part`: a detail of one of them. */
  table: 'main' | 'usual' | 'part'
  /** The way that the framework itself recommends, where it has more than one variant. */
  recommended?: true
  /** The groups that it has. Default both. */
  groups?: Group[]
  /** The topics to measure. Default all. */
  requests?: Array<Topic | 'mixed'>
  /** Its schemas are not those of Zod, and so are the texts of its errors. */
  ownSchemas?: boolean
  /** Requests that the framework documents no way for. */
  without?: string[]
  /** What the framework needs for this application, for the size of `node_modules`. */
  packages: string[]
  /** What a reader has to know about its numbers. `requests` and `groups`: only for these. */
  notes?: Array<{ text: string; requests?: string[]; groups?: Group[] }>
}

// This file is in .tmp/build/<contract or load>/frameworks/contract, and the variants are beside those.
export const folder = fileURLToPath(new URL('../../../../../', import.meta.url))
export const root = fileURLToPath(new URL('../../../../../../../', import.meta.url))
export const migrations = fileURLToPath(
  new URL('../../../../../../../examples/orders/migrations', import.meta.url),
)

export const entry = (variant: string) =>
  new URL(`../../../${variant}/frameworks/variants/${variant}/main.js`, import.meta.url)

export const describe = (variant: string): Description =>
  JSON.parse(
    readFileSync(new URL(`../../../../../variants/${variant}/variant.json`, import.meta.url), 'utf8'),
  )

import { answer } from '#lib/server/store.ts'
import type { RequestHandler } from './$types'

export const GET: RequestHandler = answer
// Any other method.
export const fallback: RequestHandler = answer

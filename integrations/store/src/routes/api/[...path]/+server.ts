import { api } from '#lib/server/api.ts'
import type { RequestHandler } from './$types'

const handler: RequestHandler = async ({ request }) => (await api()).fetch(request)

export const GET = handler
// Any other method.
export const fallback = handler

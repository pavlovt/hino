// Every request under /api goes to Hino, better-auth's routes included.
import * as env from '$app/env/private'
import { tracker } from 'tracker-api'
import type { RequestHandler } from './$types'

const handler: RequestHandler = async ({ request }) => (await tracker({ ...env })).fetch(request)

export const GET = handler
// Any other method.
export const fallback = handler

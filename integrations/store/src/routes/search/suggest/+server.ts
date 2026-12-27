// The suggestions of the search box. The browser sends no query, so the box asks here.
import { suggestions } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import type { RequestHandler } from './$types'

export const GET: RequestHandler = async ({ fetch, url }) => {
  const text = url.searchParams.get('q')?.trim() ?? ''
  if (!text) return Response.json([])
  const found = await suggestions({ fetch }, { text }).catch(asPage)
  return Response.json(found.suggestions ?? [])
}

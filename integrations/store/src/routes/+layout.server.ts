import { layout } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import type { LayoutServerLoad } from './$types'

// A server load: see "Where queries run" in TRIAL.md.
export const load: LayoutServerLoad = async ({ fetch }) => ({
  layout: await layout({ fetch }).catch(asPage),
})

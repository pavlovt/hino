import { apiOf } from '#lib/server/api.ts'
import type { LayoutServerLoad } from './$types'

export const load: LayoutServerLoad = (event) => apiOf(event).account.me()

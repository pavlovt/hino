// Schemas that several domains use.
import { z } from 'zod'

/** `:id` of a table. One that is too large for the column is a 400 too: see `databaseErrors()` in app.ts. */
export const byId = { params: z.object({ id: z.coerce.number().int().min(1) }) }

/** A text that people write. */
export const text = (max: number) => z.string().trim().max(max)

export const CURRENCY = 'EUR'
/** Whole cents. With at most 50 items of 20 pieces the total stays inside a PostgreSQL integer. */
export const price = z.number().int().min(1).max(1_000_000)

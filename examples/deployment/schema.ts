// The tables. Drizzle Kit reads this file to write the migrations, so it imports nothing of the app.
import { defineRelations } from 'drizzle-orm'
import { integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'

export const texts = pgTable('texts', {
  id: uuid().primaryKey().defaultRandom(),
  text: text().notNull(),
  /** Empty until a worker has counted. */
  words: integer(),
})

export const relations = defineRelations({ texts })

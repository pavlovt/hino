// Read by Drizzle Kit only (`drizzle-kit generate`, `check`), never by the application. Run it from
// this folder. The image has no Drizzle Kit: there `migrate.ts` applies the migrations.
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'postgresql',
  schema: './schema.ts',
  out: './migrations',
  dbCredentials: { url: process.env.DATABASE_URL! },
})

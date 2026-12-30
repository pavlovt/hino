// Read by the Prisma CLI, never by the application. The paths are relative to this file.
import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'schema.prisma',
  migrations: { path: 'migrations' },
  // `prisma generate` needs no database, so a missing variable is no error here.
  datasource: { url: process.env.DATABASE_URL ?? '' },
})

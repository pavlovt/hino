import type { NextConfig } from 'next'

export default {
  // Hino, better-auth and the database stay out of Next's bundle: Node loads them as they are. The API
  // has been compiled by its own build, so Next never sees a decorator.
  serverExternalPackages: ['hinojs', 'hono', 'better-auth', '@better-auth/drizzle-adapter', 'drizzle-orm', '@electric-sql/pglite', 'pg'],
  experimental: {
    // The body limit of the API is 6 MB for a file. The default here is 1 MB.
    serverActions: { bodySizeLimit: '6mb' },
  },
} satisfies NextConfig

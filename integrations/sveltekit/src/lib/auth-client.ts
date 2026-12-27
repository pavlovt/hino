// better-auth's own client, for the browser. Its routes are at /api/auth of this site.
import { createAuthClient } from 'better-auth/svelte'

export const authClient = createAuthClient()

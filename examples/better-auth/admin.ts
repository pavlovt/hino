// For admins only. The routes call better-auth's own endpoints, as the caller.
import { createSelectSchema } from 'drizzle-orm/zod'
import { Controller, Get, HttpCode, type Input, inject, Post, Roles } from 'hino'
import type { Context } from 'hono'
import { z } from 'zod'
import { NoteService } from './notes.js'
import { user } from './schema.js'
import { BetterAuth } from './session.js'

// The response schema is the list of what leaves the server: no session, no ban reason.
export const User = createSelectSchema(user).pick({
  id: true,
  email: true,
  name: true,
  role: true,
  banned: true,
})
const listUsers = { response: z.array(User.extend({ notes: z.number() })) }
const ban = { params: z.object({ id: z.string() }) }

@Controller('admin')
@Roles('admin') // every route of this controller; RolesGuard reads it
export class AdminController {
  private auth = inject(BetterAuth)
  private notes = inject(NoteService)

  @Get('users', listUsers)
  async users(_input: Input<typeof listUsers>, c: Context) {
    // The request's headers go along, so better-auth knows the caller and checks it again.
    const { users } = await this.auth.api.listUsers({
      query: { sortBy: 'email' },
      headers: c.req.raw.headers,
    })
    return Promise.all(
      users.map(async (user) => ({ ...user, notes: await this.notes.count({ userId: user.id }) })),
    )
  }

  // better-auth ends the user's sessions too. An id it does not know is an APIError, which
  // betterAuthRoutes() turns into the response: no `try` here.
  @Post('users/:id/ban', ban)
  @HttpCode(204)
  async ban({ params }: Input<typeof ban>, c: Context) {
    await this.auth.api.banUser({ body: { userId: params.id }, headers: c.req.raw.headers })
  }
}

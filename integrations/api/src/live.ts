// What happens in a project, for the pages that are open. The events say what changed and carry no
// data: a page loads what it shows again, through the same routes and checks as before.
import { Controller, EventLogs, Get, type Input, Injectable, inject, Sse } from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'
import { ProjectAccess } from './access.js'
import { Session } from './session.js'

const Change = z.object({
  kind: z.enum(['project', 'task', 'comment', 'attachment']),
  taskId: z.string().optional(),
  /** The user who did it. */
  by: z.string(),
  /**
   * The id that the client gave its write, so that its page knows the event of its own change and does not load
   * again what it has loaded after the write. torioki sends one. It says nothing of the user.
   */
  write: z.string().optional(),
})
export type Change = z.infer<typeof Change>

/** torioki gives 24 characters. Everybody who follows the project gets it, so not whatever length somebody sends. */
const writeOf = (c: Context) => c.req.header('x-torioki-write')?.slice(0, 64)

/** Kept in this process. With several instances, send the changes to all: see the guide on instances. */
@Injectable()
export class LiveChanges {
  readonly logs = new EventLogs<Change>({ size: 200 })

  /** Tells of what this request has changed. Call it when the change can be read: the pages load it at once. */
  add(projectId: string, change: Pick<Change, 'kind' | 'taskId'>, c: Context) {
    this.logs.add(projectId, { ...change, by: Session.get(c).user.id, write: writeOf(c) })
  }
}

const follow = {
  params: z.object({ projectId: z.uuid() }),
  headers: z.object({ 'last-event-id': z.string().optional() }),
  response: Change,
}

@Controller('projects/:projectId/changes')
export class LiveController {
  private live = inject(LiveChanges)
  private access = inject(ProjectAccess)

  @Get('', follow)
  @Sse()
  async *follow({ params, headers, signal }: Input<typeof follow>, c: Context) {
    const { user } = Session.get(c)
    await this.access.member(params.projectId, user.id)
    for await (const event of this.live.logs.read(params.projectId, headers['last-event-id'], signal)) {
      yield event
      // The log also gives an id every 15 seconds, so a member who was removed is noticed by then.
      await this.access.member(params.projectId, user.id)
    }
  }
}

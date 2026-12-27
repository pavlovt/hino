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
})
export type Change = z.infer<typeof Change>

/** Kept in this process. With several instances, send the changes to all: see the guide on instances. */
@Injectable()
export class LiveChanges {
  readonly logs = new EventLogs<Change>({ size: 200 })

  add(projectId: string, change: Change) {
    this.logs.add(projectId, change)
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

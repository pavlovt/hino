import { BodyLimit, Controller, Delete, Get, type Input, Injectable, inject, NotFoundException, Post } from 'hinojs'
import { Storage } from 'hinojs/storage'
import type { Context } from 'hono'
import { z } from 'zod'
import { ProjectAccess } from './access.js'
import { Repository } from './database.js'
import { LiveChanges } from './live.js'
import { Session } from './session.js'

const MiB = 1024 * 1024

export const Attachment = z.object({ id: z.uuid(), name: z.string(), size: z.number() })

const byId = z.object({ id: z.uuid() })
const add = {
  params: z.object({ taskId: z.uuid() }),
  body: z.object({ file: z.file('Choose a file').max(5 * MiB, 'At most 5 MB') }),
}
const get = { params: byId }
const remove = { params: byId }

const keyOf = (id: string) => `attachments/${id}`

@Injectable()
export class AttachmentService extends Repository('attachments') {
  private files = inject(Storage)

  async add(taskId: string, file: File) {
    // The name is any text that the client sends: it is kept as data, and is not a path.
    const name = file.name.replace(/\p{Cc}/gu, '').slice(0, 200) || 'file'
    const row = await this.insert({ taskId, name, size: file.size })
    try {
      await this.files.put(keyOf(row.id), file.stream())
    } catch (error) {
      await this.delete(row.id)
      throw error
    }
  }

  open(id: string) {
    return this.files.get(keyOf(id))
  }

  /** Removes the row, if it is still there, and the file. */
  async drop(id: string) {
    await this.delete(id)
    await this.files.delete(keyOf(id))
  }
}

/** Only the project of a task: TaskService is in tasks.ts, which needs this file. */
@Injectable()
class TaskLookup extends Repository('tasks') {}

@Controller()
export class AttachmentController {
  private attachments = inject(AttachmentService)
  private access = inject(ProjectAccess)
  private live = inject(LiveChanges)
  private tasks = inject(TaskLookup)

  @Post('tasks/:taskId/attachments', add)
  @BodyLimit(6 * MiB) // the file and the rest of the form
  async add({ params, body }: Input<typeof add>, c: Context) {
    const by = Session.get(c).user.id
    const task = await this.tasks.getById(params.taskId)
    await this.access.member(task.projectId, by)
    await this.attachments.add(params.taskId, body.file)
    this.live.add(task.projectId, { kind: 'attachment', taskId: params.taskId, by })
  }

  @Get('attachments/:id', get)
  async get({ params }: Input<typeof get>, c: Context) {
    const attachment = await this.mine(params.id, c)
    const file = await this.attachments.open(params.id)
    if (!file) throw new NotFoundException('The file is gone')
    return new Response(file.stream, {
      headers: {
        // Always bytes to be saved: a page that somebody uploaded must not run on this origin.
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
        'content-length': String(attachment.size),
        'x-content-type-options': 'nosniff',
      },
    })
  }

  @Delete('attachments/:id', remove)
  async remove({ params }: Input<typeof remove>, c: Context) {
    const { task } = await this.mine(params.id, c)
    await this.attachments.drop(params.id)
    this.live.add(task.projectId, { kind: 'attachment', taskId: task.id, by: Session.get(c).user.id })
  }

  private async mine(id: string, c: Context) {
    const attachment = await this.attachments.findFirst({ where: { id }, with: { task: true } })
    if (!attachment) throw new NotFoundException('No such file')
    await this.access.member(attachment.task.projectId, Session.get(c).user.id)
    return attachment
  }
}

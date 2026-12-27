import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  type Input,
  Injectable,
  inject,
  NotFoundException,
  Patch,
  Post,
} from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'
import { MemberService, ProjectAccess } from './access.js'
import { Attachment, AttachmentService } from './attachments.js'
import { Repository } from './database.js'
import { LiveChanges } from './live.js'
import { Person } from './projects.js'
import { taskStatus } from './schema.js'
import { Session } from './session.js'

const Status = z.enum(taskStatus.enumValues)
export const Task = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  title: z.string(),
  description: z.string(),
  status: Status,
  dueOn: z.string().nullable(),
  version: z.number(),
  assignee: Person.nullable(),
})
export const Comment = z.object({
  id: z.uuid(),
  text: z.string(),
  createdAt: z.date(),
  author: Person.nullable(),
})
export const TaskDetail = Task.extend({ comments: z.array(Comment), attachments: z.array(Attachment) })

const fields = {
  title: z.string().trim().min(1, 'Give the task a title').max(200),
  description: z.string().trim().max(10_000),
  status: Status,
  assigneeId: z.string().nullable(),
  dueOn: z.iso.date('Enter a date').nullable(),
}
const inProject = z.object({ projectId: z.uuid() })
const byId = z.object({ id: z.uuid() })
const list = {
  params: inProject,
  query: z.object({ search: z.string().trim().max(200).optional(), assignee: z.string().optional() }),
  response: z.array(Task),
}
const create = {
  params: inProject,
  body: z.object(fields).partial().required({ title: true }),
  response: z.object({ id: z.uuid() }),
}
const get = { params: byId, response: TaskDetail }
// The version that the page was made from: the change is refused when somebody was faster.
const update = { params: byId, body: z.object({ ...z.object(fields).partial().shape, version: z.number().int() }) }
const remove = { params: byId }
const comment = {
  params: byId,
  body: z.object({ text: z.string().trim().min(1, 'Write something first').max(5000) }),
}

@Injectable()
export class CommentService extends Repository('comments') {}

type TaskValues = Partial<Omit<z.infer<typeof create.body>, 'title'>> & { title?: string }

@Injectable()
export class TaskService extends Repository('tasks', { version: 'version' }) {
  private members = inject(MemberService)

  list(projectId: string, { search, assignee }: { search?: string; assignee?: string }) {
    return this.findMany({
      where: {
        projectId,
        // A percent sign in the search means itself.
        ...(search ? { title: { ilike: `%${search.replace(/[\\%_]/g, '\\$&')}%` } } : {}),
        ...(assignee ? { assigneeId: assignee } : {}),
      },
      with: { assignee: true },
      orderBy: { createdAt: 'asc' },
    })
  }

  detail(id: string) {
    return this.findOrThrow({
      where: { id },
      with: {
        assignee: true,
        comments: { with: { author: true }, orderBy: { createdAt: 'asc' } },
        attachments: { orderBy: { createdAt: 'asc' } },
      },
    })
  }

  /** The rule that the database cannot check: a task is given to a member of its project. */
  async checkAssignee(projectId: string, { assigneeId }: TaskValues) {
    if (assigneeId && !(await this.members.findById({ projectId, userId: assigneeId }))) {
      throw new BadRequestException('Give the task to a member of the project')
    }
  }
}

@Controller('projects/:projectId/tasks')
export class ProjectTaskController {
  private tasks = inject(TaskService)
  private access = inject(ProjectAccess)
  private live = inject(LiveChanges)

  @Get('', list)
  async list({ params, query }: Input<typeof list>, c: Context) {
    await this.access.member(params.projectId, Session.get(c).user.id)
    return this.tasks.list(params.projectId, query)
  }

  @Post('', create)
  async create({ params, body }: Input<typeof create>, c: Context) {
    const by = Session.get(c).user.id
    await this.access.member(params.projectId, by)
    await this.tasks.checkAssignee(params.projectId, body)
    const task = await this.tasks.insert({ ...body, projectId: params.projectId })
    this.live.add(params.projectId, { kind: 'task', taskId: task.id, by })
    return { id: task.id }
  }
}

@Controller('tasks')
export class TaskController {
  private tasks = inject(TaskService)
  private comments = inject(CommentService)
  private attachments = inject(AttachmentService)
  private access = inject(ProjectAccess)
  private live = inject(LiveChanges)

  @Get(':id', get)
  async get({ params }: Input<typeof get>, c: Context): Promise<z.infer<typeof TaskDetail>> {
    await this.mine(params.id, c)
    return this.tasks.detail(params.id)
  }

  @Patch(':id', update)
  async update({ params, body: { version, ...values } }: Input<typeof update>, c: Context) {
    const task = await this.mine(params.id, c)
    await this.tasks.checkAssignee(task.projectId, values)
    // Somebody else's change in between is a 409: databaseErrors() in app.ts makes it one.
    await this.tasks.update(params.id, values, { version })
    this.changed(task, 'task', c)
  }

  @Delete(':id', remove)
  async remove({ params }: Input<typeof remove>, c: Context) {
    const task = await this.mine(params.id, c)
    const files = await this.attachments.findMany({ where: { taskId: params.id } })
    await this.tasks.delete(params.id)
    for (const file of files) await this.attachments.drop(file.id)
    this.changed(task, 'task', c)
  }

  @Post(':id/comments', comment)
  async comment({ params, body }: Input<typeof comment>, c: Context) {
    const task = await this.mine(params.id, c)
    await this.comments.insert({ taskId: params.id, authorId: Session.get(c).user.id, text: body.text })
    this.changed(task, 'comment', c)
  }

  /** The task, if the caller is a member of its project. */
  private async mine(id: string, c: Context) {
    const task = await this.tasks.findById(id)
    if (!task) throw new NotFoundException('No such task')
    await this.access.member(task.projectId, Session.get(c).user.id)
    return task
  }

  private changed(task: { id: string; projectId: string }, kind: 'task' | 'comment', c: Context) {
    this.live.add(task.projectId, { kind, taskId: task.id, by: Session.get(c).user.id })
  }
}

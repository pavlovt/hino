import {
  Controller,
  ConflictException,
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
import { AttachmentService } from './attachments.js'
import { Repository } from './database.js'
import { LiveChanges } from './live.js'
import { Session } from './session.js'

export const Person = z.object({ id: z.string(), name: z.string() })
export const Member = Person.extend({ email: z.string(), role: z.enum(['owner', 'member']) })
export const ProjectSummary = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  open: z.number(),
  done: z.number(),
})
export const Project = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  role: z.enum(['owner', 'member']),
  members: z.array(Member),
})

const fields = {
  name: z.string().trim().min(1, 'Give the project a name').max(100),
  description: z.string().trim().max(1000),
}
const byId = z.object({ id: z.uuid() })
const list = { response: z.array(ProjectSummary) }
const create = {
  body: z.object({ name: fields.name, description: fields.description.default('') }),
  response: z.object({ id: z.uuid() }),
}
const get = { params: byId, response: Project }
const update = { params: byId, body: z.object(fields).partial() }
const remove = { params: byId }
const invite = { params: byId, body: z.object({ email: z.email('Enter an email address').trim().toLowerCase() }) }
const dismiss = { params: byId.extend({ userId: z.string() }) }

@Injectable()
export class UserService extends Repository('user') {}

@Injectable()
export class ProjectService extends Repository('projects') {
  private members = inject(MemberService)
  private users = inject(UserService)
  private attachments = inject(AttachmentService)

  async of(userId: string) {
    const rows = await this.findMany({
      where: { members: { userId } },
      with: { tasks: { columns: { status: true } } },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map(({ tasks, ...project }) => {
      const done = tasks.filter(({ status }) => status === 'done').length
      return { ...project, done, open: tasks.length - done }
    })
  }

  start(userId: string, values: { name: string; description: string }) {
    return this.transaction(async () => {
      const project = await this.insert(values)
      await this.members.insert({ projectId: project.id, userId, role: 'owner' })
      return project
    })
  }

  membersOf(projectId: string) {
    return this.members.findMany({ where: { projectId }, with: { user: true } })
  }

  async invite(projectId: string, email: string) {
    const user = await this.users.findFirst({ where: { email } })
    if (!user) throw new NotFoundException(`Nobody has signed up with ${email}`)
    if (await this.members.findById({ projectId, userId: user.id })) {
      throw new ConflictException(`${user.name} is a member already`)
    }
    await this.members.insert({ projectId, userId: user.id })
  }

  async dismiss(projectId: string, userId: string) {
    const member = await this.members.getById({ projectId, userId })
    if (member.role === 'owner') throw new ConflictException('The owner cannot leave the project')
    await this.members.delete({ projectId, userId })
  }

  /** The database removes the rows of the project's tasks by itself, and nobody removes their files. */
  async remove(id: string) {
    const files = await this.attachments.findMany({ where: { task: { projectId: id } } })
    await this.delete(id)
    for (const file of files) await this.attachments.drop(file.id)
  }
}

@Controller('projects')
export class ProjectController {
  private projects = inject(ProjectService)
  private access = inject(ProjectAccess)
  private live = inject(LiveChanges)

  @Get('', list)
  list(_input: Input<typeof list>, c: Context) {
    return this.projects.of(Session.get(c).user.id)
  }

  @Post('', create)
  async create({ body }: Input<typeof create>, c: Context) {
    return this.projects.start(Session.get(c).user.id, body)
  }

  @Get(':id', get)
  async get({ params }: Input<typeof get>, c: Context): Promise<z.infer<typeof Project>> {
    const { role } = await this.access.member(params.id, Session.get(c).user.id)
    const project = await this.projects.getById(params.id)
    const members = await this.projects.membersOf(params.id)
    return { ...project, role, members: members.map(({ user, role }) => ({ ...user, role })) }
  }

  @Patch(':id', update)
  async update({ params, body }: Input<typeof update>, c: Context) {
    const by = Session.get(c).user.id
    await this.access.owner(params.id, by)
    if (Object.keys(body).length > 0) await this.projects.update(params.id, body)
    this.live.add(params.id, { kind: 'project', by })
  }

  @Delete(':id', remove)
  async remove({ params }: Input<typeof remove>, c: Context) {
    const by = Session.get(c).user.id
    await this.access.owner(params.id, by)
    await this.projects.remove(params.id)
    // The open pages load it again, and find that it is gone.
    this.live.add(params.id, { kind: 'project', by })
  }

  @Post(':id/members', invite)
  async invite({ params, body }: Input<typeof invite>, c: Context) {
    const by = Session.get(c).user.id
    await this.access.owner(params.id, by)
    await this.projects.invite(params.id, body.email)
    this.live.add(params.id, { kind: 'project', by })
  }

  @Delete(':id/members/:userId', dismiss)
  async dismiss({ params }: Input<typeof dismiss>, c: Context) {
    const by = Session.get(c).user.id
    // A member may leave. To remove somebody else, one has to be the owner.
    if (params.userId === by) await this.access.member(params.id, by)
    else await this.access.owner(params.id, by)
    await this.projects.dismiss(params.id, params.userId)
    this.live.add(params.id, { kind: 'project', by })
  }
}

/**
 * Validation: one set of schemas per route checks body, params, query and cookies, types the
 * handler, filters the response, and limits the size.
 *
 * Guide: docs/validation.md
 *
 * Not like Nest: no `ValidationPipe`, no `ParseIntPipe`, no DTO classes with
 * class-validator decorators. The schemas are the route decorator's second argument, and
 * the handler's `input` is typed from them with `Input<typeof schemas>`. Any Standard
 * Schema library works; this example uses zod.
 */
import {
  type AppOptions,
  BodyLimit,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  Post,
  reply,
} from 'hinojs'
import { z } from 'zod'

const Task = z.object({
  id: z.number(),
  title: z.string(),
  tags: z.array(z.string()),
  done: z.boolean(),
})

// Each route's schemas are a constant, so the handler can name their type.
const listTasks = {
  // Query values arrive as strings: coerce them, and give defaults.
  query: z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    tag: z.string().optional(),
  }),
  response: z.array(Task),
}
const createTask = {
  body: z.object({ title: z.string().min(1).max(120), tags: z.array(z.string()).default([]) }),
  response: Task,
}
const getTask = { params: z.object({ id: z.coerce.number().int().positive() }), response: Task }
const importTasks = {
  headers: z.object({ 'x-import-key': z.string().min(8) }),
  body: z.array(createTask.body).min(1),
}
// A route with more than one answer declares each status, and reads a cookie.
const exportTasks = {
  cookies: z.object({ session: z.string().min(8) }),
  body: z.object({ format: z.enum(['json', 'csv']) }),
  responses: {
    200: z.object({ tasks: z.array(Task) }),
    202: z.object({ jobId: z.string() }),
  },
}

type StoredTask = z.infer<typeof Task> & { ownerEmail: string }

@Injectable()
export class TaskStore {
  private tasks: StoredTask[] = []

  add(input: { title: string; tags: string[] }): StoredTask {
    const task = { id: this.tasks.length + 1, done: false, ownerEmail: 'ada@example.com', ...input }
    this.tasks.push(task)
    return task
  }

  list = (limit: number, tag?: string) =>
    this.tasks.filter((task) => !tag || task.tags.includes(tag)).slice(0, limit)
  find = (id: number) => this.tasks.find((task) => task.id === id)
}

@Controller('tasks')
export class TaskController {
  private tasks = inject(TaskStore)

  @Get('', listTasks)
  list({ query }: Input<typeof listTasks>) {
    return this.tasks.list(query.limit, query.tag) // query.limit is a number
  }

  @Post('', createTask)
  create({ body }: Input<typeof createTask>) {
    // The stored task has `ownerEmail`. The response schema does not, so it is not sent.
    return this.tasks.add(body)
  }

  @Get(':id', getTask)
  get({ params }: Input<typeof getTask>) {
    return this.tasks.find(params.id) // params.id is a number
  }

  @Post('import', importTasks)
  import({ body, headers }: Input<typeof importTasks>) {
    for (const task of body) this.tasks.add(task)
    return { imported: body.length, key: headers['x-import-key'] }
  }

  @Post('export', exportTasks)
  @BodyLimit(1024) // this route's own limit, in bytes; the app's is in `options` below
  exportAll({ body, cookies }: Input<typeof exportTasks>) {
    // reply() says which of the declared statuses this is. Its value is checked against the
    // schema of that status, by the compiler and when it is sent.
    if (body.format === 'csv') return reply(202, { jobId: `export-for-${cookies.session}` })
    return reply(200, { tasks: this.tasks.list(100) })
  }
}

// A body over 100 KB is a 413 before anything of the route runs.
export const options = {
  controllers: [TaskController],
  bodyLimit: 100 * 1024,
  // The default, written out: a result goes through the route's `response` schema, which drops
  // the fields that are not in it. With `false` it goes out as the handler returned it.
  validateResponses: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)

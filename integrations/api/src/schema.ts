// The tables and their relations. Drizzle Kit loads this file by itself to write migrations, so it
// imports nothing from Hino.
import { defineRelations, sql } from 'drizzle-orm'
import { date, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { account, authRelations, session, user, verification } from './auth-schema.js'

export { account, session, user, verification }

const id = () => uuid().primaryKey().default(sql`gen_random_uuid()`)
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow()

export const taskStatus = pgEnum('task_status', ['todo', 'doing', 'done'])
export const memberRole = pgEnum('member_role', ['owner', 'member'])

export const projects = pgTable('projects', {
  id: id(),
  name: text().notNull(),
  description: text().notNull().default(''),
  createdAt: createdAt(),
})

export const members = pgTable(
  'members',
  {
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: memberRole().notNull().default('member'),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.userId] }), index().on(table.userId)],
)

export const tasks = pgTable(
  'tasks',
  {
    id: id(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    description: text().notNull().default(''),
    status: taskStatus().notNull().default('todo'),
    assigneeId: text().references(() => user.id, { onDelete: 'set null' }),
    dueOn: date(),
    // Goes up with every change, so that two people cannot overwrite each other without noticing.
    version: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.projectId, table.createdAt)],
)

export const comments = pgTable(
  'comments',
  {
    id: id(),
    taskId: uuid()
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    authorId: text().references(() => user.id, { onDelete: 'set null' }),
    text: text().notNull(),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.taskId, table.createdAt)],
)

export const attachments = pgTable(
  'attachments',
  {
    id: id(),
    taskId: uuid()
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    size: integer().notNull(),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.taskId)],
)

const tables = { user, session, account, verification, projects, members, tasks, comments, attachments }

export const relations = {
  ...defineRelations(tables, (r) => ({
    projects: {
      members: r.many.members({ from: r.projects.id, to: r.members.projectId }),
      tasks: r.many.tasks({ from: r.projects.id, to: r.tasks.projectId }),
    },
    members: {
      user: r.one.user({ from: r.members.userId, to: r.user.id, optional: false }),
      project: r.one.projects({ from: r.members.projectId, to: r.projects.id, optional: false }),
    },
    tasks: {
      assignee: r.one.user({ from: r.tasks.assigneeId, to: r.user.id }),
      comments: r.many.comments({ from: r.tasks.id, to: r.comments.taskId }),
      attachments: r.many.attachments({ from: r.tasks.id, to: r.attachments.taskId }),
    },
    comments: {
      author: r.one.user({ from: r.comments.authorId, to: r.user.id }),
      task: r.one.tasks({ from: r.comments.taskId, to: r.tasks.id, optional: false }),
    },
    attachments: {
      task: r.one.tasks({ from: r.attachments.taskId, to: r.tasks.id, optional: false }),
    },
  })),
  ...authRelations,
}

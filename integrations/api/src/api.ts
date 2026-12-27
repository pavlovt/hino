// The controllers by the names that the typed client uses: `client.projects.list()`.
import { AccountController } from './account.js'
import { AttachmentController } from './attachments.js'
import { LiveController } from './live.js'
import { ProjectController } from './projects.js'
import { ProjectTaskController, TaskController } from './tasks.js'

export const api = {
  account: AccountController,
  projects: ProjectController,
  projectTasks: ProjectTaskController,
  tasks: TaskController,
  attachments: AttachmentController,
  live: LiveController,
}
export type Api = typeof api

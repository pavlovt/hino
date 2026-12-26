/**
 * Tasks from the command line: a seed, a one-off script and a console that run with the app's
 * services, without a server, consumers or schedules.
 *
 * Guide: docs/tasks.md
 *
 * Not like Nest: no `createApplicationContext()` and no nest-commander. `runCommands()` boots the
 * same options that the server boots, and a command is a function with a schema.
 */
import { type AppOptions, createApp, Injectable } from 'hinojs'
import { events, OnEvent } from 'hinojs/events'

export interface User {
  id: number
  email: string
}

/** Stands for a repository over a database. */
@Injectable()
export class Users {
  readonly rows: User[] = []

  async add(email: string): Promise<User> {
    const user = { id: this.rows.length + 1, email }
    this.rows.push(user)
    return user
  }
}

@Injectable()
export class Welcomes {
  readonly sent: string[] = []

  // Runs in the process that emits, a task's too.
  @OnEvent('user.added')
  welcome(user: User) {
    this.sent.push(user.email)
  }
}

export const options = {
  providers: [Users, Welcomes],
  plugins: [events()],
  health: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)

import { Component, computed, inject, input, signal } from '@angular/core'
import { Router, RouterLink } from '@angular/router'
import { injectClient, query } from 'torioki/angular'
import { STATUSES, type Status } from 'tracker-api/client'
import { ActionForm } from './action-form'
import { api, calls, send } from './api'
import { refused } from './loading'
import { Failure, follow, pageTitle } from './page'

@Component({
  selector: 'app-task',
  imports: [ActionForm, Failure, RouterLink],
  template: `
    @if (failure(); as status) {
      <app-failure [failed]="status" />
    } @else if (loaded(); as loaded) {
      <a [routerLink]="['/projects', loaded.project.id]">{{ loaded.project.name }}</a>
      <h1>{{ loaded.task.title }}</h1>
      <div class="columns">
        <div class="stack">
          <section class="panel">
            <!--
              The page loads the task again whenever somebody changes the project. What is typed and not saved
              stays, since the fields have only their first value from here. Another version of the task
              starts a new form.
            -->
            @for (task of [loaded.task]; track task.version) {
              <form class="stack" [run]="save(task.version)" label="Save">
                <label>Title <input name="title" [attr.value]="task.title" required maxlength="200"></label>
                <label>
                  Description
                  <textarea name="description" [value]="task.description" maxlength="10000"></textarea>
                </label>
                <label>
                  Status
                  <select name="status">
                    @for (status of statuses; track status.value) {
                      <option [value]="status.value" [attr.selected]="status.value === task.status ? '' : null">
                        {{ status.label }}
                      </option>
                    }
                  </select>
                </label>
                <label>
                  Assigned to
                  <select name="assigneeId">
                    <option value="">Nobody</option>
                    @for (member of loaded.project.members; track member.id) {
                      <option [value]="member.id" [attr.selected]="member.id === task.assignee?.id ? '' : null">
                        {{ member.name }}
                      </option>
                    }
                  </select>
                </label>
                <label>Due <input name="dueOn" type="date" [attr.value]="task.dueOn"></label>
              </form>
            }
          </section>

          <section class="panel">
            <h2>Comments</h2>
            @for (entry of loaded.task.comments; track entry.id) {
              <article class="comment"><div class="small muted">
                {{ entry.author?.name ?? 'Somebody who left' }},
                <time [attr.datetime]="entry.createdAt">{{ timeOf(entry.createdAt) }}</time>
              </div>{{ entry.text }}</article>
            }
            <form class="stack" [run]="comment" label="Comment" [resets]="true">
              <textarea name="text" aria-label="Your comment" required maxlength="5000"></textarea>
            </form>
          </section>
        </div>

        <div class="stack">
          <section class="panel stack">
            <h2>Files</h2>
            <ul class="plain stack">
              @for (file of loaded.task.attachments; track file.id) {
                <li class="row between">
                  <!-- Not a routerLink: it is a file of the API and not a page. -->
                  <a [href]="'/api/attachments/' + file.id">{{ file.name }}</a>
                  <form [run]="detach(file.id)" label="Remove" button="quiet slim"></form>
                </li>
              }
            </ul>
            <form class="stack" [run]="attach" label="Attach" [resets]="true">
              <input name="file" type="file" aria-label="File, at most 5 MB" required>
            </form>
          </section>
          <form [run]="remove" label="Delete task" button="danger"></form>
        </div>
      </div>
    }
  `,
})
export class TaskPage {
  private readonly client = injectClient(api)
  private readonly router = inject(Router)
  readonly id = input.required<string>()
  readonly failed = input<number>()
  private readonly leaving = signal(false)
  protected readonly statuses = STATUSES

  protected readonly task = query(api, () => calls.tasks.get.request({ params: { id: this.id() } }))
  private readonly projectId = computed(() => this.task.current?.projectId)
  protected readonly project = query(api, () => {
    const id = this.projectId()
    return id ? calls.projects.get.request({ params: { id } }) : null
  })
  protected readonly loaded = computed(() => {
    const task = this.task.current
    const project = this.project.current
    return task && project ? { task, project } : undefined
  })
  protected readonly failure = computed(() => this.failed() ?? refused(this.task, this.project))

  constructor() {
    pageTitle(() => (this.failure() ? undefined : this.task.current?.title))
    follow(() => (this.failure() || this.leaving() ? undefined : this.projectId()))
  }

  protected timeOf(at: string) {
    return `${at.slice(0, 16).replace('T', ' ')} UTC`
  }

  protected save(version: number) {
    return (form: FormData) => {
      const value = (name: string) => String(form.get(name))
      const body = {
        version,
        title: value('title'),
        description: value('description'),
        status: value('status') as Status,
        assigneeId: value('assigneeId') || null,
        dueOn: value('dueOn') || null,
      }
      return send(this.client, calls.tasks.update.request({ params: { id: this.id() }, body }))
    }
  }

  protected readonly comment = (form: FormData) =>
    send(
      this.client,
      calls.tasks.comment.request({ params: { id: this.id() }, body: { text: String(form.get('text')) } }),
    )

  protected readonly attach = (form: FormData) =>
    send(
      this.client,
      calls.attachments.add.request({ params: { taskId: this.id() }, body: { file: form.get('file') as File } }),
    )

  protected detach(id: string) {
    return () => send(this.client, calls.attachments.remove.request({ params: { id } }))
  }

  protected readonly remove = async () => {
    const projectId = this.projectId()
    this.leaving.set(true)
    try {
      // The board and the lists are dropped, and not the task: this page still shows it.
      const invalidates = ['/api/projects']
      await send(this.client, calls.tasks.remove.request({ params: { id: this.id() } }), { invalidates })
    } catch (error) {
      this.leaving.set(false)
      throw error
    }
    await this.router.navigate(['/projects', projectId])
  }
}

import { Component, computed, inject, input } from '@angular/core'
import { Router, RouterLink } from '@angular/router'
import { injectClient, query } from 'getby.js/angular'
import { STATUSES, type Status, type Task } from 'tracker-api/client'
import { ActionForm } from './action-form'
import { api, calls, text } from './api'
import { Failure, failureOf, follow, pageTitle } from './page'

/** The board of a project. The filter is in the URL. */
@Component({
  selector: 'app-project',
  imports: [ActionForm, Failure, RouterLink],
  template: `
    @if (failure(); as status) {
      <app-failure [failed]="status" />
    } @else if (project.current; as project) {
      <div class="row between">
        <h1>{{ project.name }}</h1>
        <a [routerLink]="['/projects', id(), 'settings']">Members and settings</a>
      </div>
      @if (project.description) {
        <p class="muted">{{ project.description }}</p>
      }

      <!-- By its key: another filter in the URL, for example by the back button, starts a new form. -->
      @for (filter of [{ key: search() + ' ' + assignee() }]; track filter.key) {
        <form class="row" role="search" (submit)="show($event)">
          <input
            name="search"
            type="search"
            placeholder="Search tasks"
            aria-label="Search tasks"
            [attr.value]="search()"
          >
          <select name="assignee" aria-label="Assigned to">
            <option value="">Everybody</option>
            @for (member of project.members; track member.id) {
              <option [value]="member.id" [attr.selected]="member.id === assignee() ? '' : null">
                {{ member.name }}
              </option>
            }
          </select>
          <button type="submit" class="quiet">Filter</button>
        </form>
      }

      <div class="board">
        @for (column of board(); track column.value) {
          <section [attr.data-status]="column.value" [attr.aria-label]="column.label">
            <h2>{{ column.label }} <span class="muted">{{ column.tasks.length }}</span></h2>
            <ul class="plain">
              @for (task of column.tasks; track task.id) {
                <li>
                  <a [routerLink]="['/tasks', task.id]">{{ task.title }}</a>
                  <p class="small muted">{{ dueOf(task) }}</p>
                  <div class="row">
                    @for (move of column.moves; track move.value) {
                      <form [run]="move.run(task)" [label]="move.label" button="quiet slim"></form>
                    }
                  </div>
                </li>
              }
            </ul>
          </section>
        }
      </div>

      <form class="row" [run]="add" label="Add task" [resets]="true">
        <input name="title" placeholder="What needs to be done?" aria-label="New task" required maxlength="200">
      </form>
    } @else {
      <p class="muted">Loading</p>
    }
  `,
})
export class ProjectPage {
  private readonly client = injectClient(api)
  private readonly router = inject(Router)
  readonly id = input.required<string>()
  readonly search = input('', { transform: text })
  readonly assignee = input('', { transform: text })

  protected readonly project = query(api, () => calls.projects.get.request({ params: { id: this.id() } }))
  // Another filter shows the tasks of the last one until its own are there.
  protected readonly tasks = query(
    api,
    () =>
      calls.projectTasks.list.request({
        params: { projectId: this.id() },
        query: { search: this.search() || undefined, assignee: this.assignee() || undefined },
      }),
    { keepPrevious: true },
  )
  protected readonly failure = failureOf(this.project, this.tasks)

  protected readonly board = computed(() =>
    STATUSES.map((column) => ({
      ...column,
      tasks: (this.tasks.current ?? []).filter((task) => task.status === column.value),
      moves: STATUSES.filter(({ value }) => value !== column.value).map((to) => ({
        ...to,
        run: (task: Task) => () => this.move(task, to.value),
      })),
    })),
  )

  constructor() {
    pageTitle(() => (this.failure() ? undefined : this.project.current?.name))
    follow(() => (this.failure() ? undefined : this.id()))
  }

  protected dueOf(task: Task) {
    return [task.assignee?.name, task.dueOn && `due ${task.dueOn}`].filter(Boolean).join(', ')
  }

  protected show(event: Event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const queryParams = Object.fromEntries([...form].filter(([, value]) => value !== ''))
    return this.router.navigate(['/projects', this.id()], { queryParams })
  }

  protected readonly add = (form: FormData) =>
    this.client.send(
      calls.projectTasks.create.request({
        params: { projectId: this.id() },
        body: { title: String(form.get('title')) },
      }),
    )

  private move(task: Task, status: Status) {
    const call = { params: { id: task.id }, body: { version: task.version, status } }
    return this.client.send(calls.tasks.update.request(call))
  }
}

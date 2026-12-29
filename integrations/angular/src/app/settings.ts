import { Component, computed, inject, input, signal } from '@angular/core'
import { Router, RouterLink } from '@angular/router'
import { injectClient, query } from 'torioki/angular'
import { ActionForm } from './action-form'
import { api, calls, send } from './api'
import { refused } from './loading'
import { Failure, follow, pageTitle } from './page'

@Component({
  selector: 'app-settings',
  imports: [ActionForm, Failure, RouterLink],
  template: `
    @if (failure(); as status) {
      <app-failure [failed]="status" />
    } @else if (project.current; as project) {
      <a [routerLink]="['/projects', project.id]">{{ project.name }}</a>
      <h1>Members and settings</h1>
      <div class="columns">
        <section class="panel stack">
          <h2>Members</h2>
          <ul class="plain stack">
            @for (member of project.members; track member.id) {
              <li class="row between">
                <span>{{ member.name }} <span class="small muted">{{ member.email }}</span></span>
                @if (member.role === 'owner') {
                  <span class="small muted">Owner</span>
                } @else if (project.role === 'owner') {
                  <form [run]="dismiss(member.id)" label="Remove" button="quiet slim"></form>
                }
              </li>
            }
          </ul>
          @if (project.role === 'owner') {
            <form class="stack" [run]="invite" label="Add member" [resets]="true">
              <label>Email of somebody who has signed up <input name="email" type="email" required></label>
            </form>
          }
        </section>
        @if (project.role === 'owner') {
          <section class="panel stack">
            <h2>Project</h2>
            <!-- By its key: when somebody else has saved, the form starts again with what they saved. -->
            @for (form of [{ key: project.name + ' ' + project.description }]; track form.key) {
              <form class="stack" [run]="save" label="Save">
                <label>Name <input name="name" [attr.value]="project.name" required maxlength="100"></label>
                <label>
                  Description
                  <textarea name="description" [value]="project.description" maxlength="1000"></textarea>
                </label>
              </form>
            }
            <form class="stack" [run]="remove" label="Delete project" button="danger">
              <p class="small muted">Deletes its tasks, comments and files. This cannot be undone.</p>
            </form>
          </section>
        }
      </div>
    }
  `,
})
export class SettingsPage {
  private readonly client = injectClient(api)
  private readonly router = inject(Router)
  readonly id = input.required<string>()
  readonly failed = input<number>()
  private readonly leaving = signal(false)

  protected readonly project = query(api, () => calls.projects.get.request({ params: { id: this.id() } }))
  protected readonly failure = computed(() => this.failed() ?? refused(this.project))

  constructor() {
    pageTitle(() => (this.failure() ? undefined : 'Members and settings'))
    follow(() => (this.failure() || this.leaving() ? undefined : this.id()))
  }

  protected readonly invite = (form: FormData) =>
    send(
      this.client,
      calls.projects.invite.request({ params: { id: this.id() }, body: { email: String(form.get('email')) } }),
    )

  protected dismiss(userId: string) {
    return () => send(this.client, calls.projects.dismiss.request({ params: { id: this.id(), userId } }))
  }

  protected readonly save = (form: FormData) => {
    const body = { name: String(form.get('name')), description: String(form.get('description')) }
    return send(this.client, calls.projects.update.request({ params: { id: this.id() }, body }))
  }

  protected readonly remove = async () => {
    this.leaving.set(true)
    try {
      // Only the list is dropped: this page still shows the project, and would ask for it in vain.
      const invalidates = [{ exact: '/api/projects' }]
      await send(this.client, calls.projects.remove.request({ params: { id: this.id() } }), { invalidates })
    } catch (error) {
      this.leaving.set(false)
      throw error
    }
    await this.router.navigateByUrl('/projects')
  }
}

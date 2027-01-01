import { Component, inject, input } from '@angular/core'
import { Router, RouterLink } from '@angular/router'
import { injectClient, query } from 'getby.js/angular'
import { ActionForm } from './action-form'
import { api, calls } from './api'
import { Failure, failureOf, follow, pageTitle } from './page'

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
    } @else {
      <p class="muted">Loading</p>
    }
  `,
})
export class SettingsPage {
  private readonly client = injectClient(api)
  private readonly router = inject(Router)
  readonly id = input.required<string>()

  protected readonly project = query(api, () => calls.projects.get.request({ params: { id: this.id() } }))
  protected readonly failure = failureOf(this.project)

  constructor() {
    pageTitle(() => (this.failure() ? undefined : 'Members and settings'))
    follow(() => (this.failure() ? undefined : this.id()))
  }

  protected readonly invite = (form: FormData) =>
    this.client.send(
      calls.projects.invite.request({ params: { id: this.id() }, body: { email: String(form.get('email')) } }),
    )

  protected dismiss(userId: string) {
    return () => this.client.send(calls.projects.dismiss.request({ params: { id: this.id(), userId } }))
  }

  protected readonly save = (form: FormData) => {
    const body = { name: String(form.get('name')), description: String(form.get('description')) }
    return this.client.send(calls.projects.update.request({ params: { id: this.id() }, body }))
  }

  protected readonly remove = async () => {
    // This page still shows the project, and would ask for it in vain.
    this.project.stop()
    try {
      await this.client.send(calls.projects.remove.request({ params: { id: this.id() } }))
    } catch (error) {
      this.project.refetch()
      throw error
    }
    await this.router.navigateByUrl('/projects')
  }
}

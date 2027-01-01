import { Component, inject } from '@angular/core'
import { Router, RouterLink } from '@angular/router'
import { injectClient, query } from 'getby.js/angular'
import { ActionForm } from './action-form'
import { api, calls } from './api'
import { Failure, failureOf, pageTitle } from './page'

@Component({
  selector: 'app-projects',
  imports: [ActionForm, Failure, RouterLink],
  template: `
    @if (failure(); as status) {
      <app-failure [failed]="status" />
    } @else if (projects.current; as list) {
      <h1>Projects</h1>
      @if (list.length === 0) {
        <p class="muted">You have no projects yet. Start one below.</p>
      }
      <ul class="cards plain">
        @for (project of list; track project.id) {
          <li class="panel">
            <h2><a [routerLink]="['/projects', project.id]">{{ project.name }}</a></h2>
            @if (project.description) {
              <p>{{ project.description }}</p>
            }
            <p class="small muted">{{ project.open }} open, {{ project.done }} done</p>
          </li>
        }
      </ul>
      <section class="panel narrow">
        <h2>New project</h2>
        <form class="stack" [run]="create" label="Create project">
          <label>Name <input name="name" required maxlength="100"></label>
          <label>Description <textarea name="description" maxlength="1000"></textarea></label>
        </form>
      </section>
    } @else {
      <p class="muted">Loading</p>
    }
  `,
})
export class ProjectsPage {
  private readonly client = injectClient(api)
  private readonly router = inject(Router)
  // Not kept for long: this page follows no project, so nobody tells it of a change.
  protected readonly projects = query(api, () => calls.projects.list.request(), { staleTime: 5000 })
  protected readonly failure = failureOf(this.projects)

  constructor() {
    pageTitle(() => 'Projects')
  }

  protected readonly create = async (form: FormData) => {
    const body = { name: String(form.get('name')), description: String(form.get('description')) }
    // The list is dropped when the page is left, or it would show the project for a moment first.
    const { id } = await this.client.send(calls.projects.create.request({ body }), { invalidates: false })
    await this.router.navigate(['/projects', id])
    await this.client.invalidate({ exact: '/api/projects' })
  }
}

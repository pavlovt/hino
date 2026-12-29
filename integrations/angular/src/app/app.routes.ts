import type { Routes } from '@angular/router'
import { SignIn, SignUp } from './account'
import { calls, tasksOf, text } from './api'
import { failure, missing, signedIn, signedOut } from './loading'
import { Failure } from './page'
import { ProjectPage } from './project'
import { ProjectsPage } from './projects'
import { SettingsPage } from './settings'
import { TaskPage } from './task'

const projectOf = (id: string) => calls.projects.get.request({ params: { id } })

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'projects' },
  { path: 'sign-in', component: SignIn, canActivate: [signedOut] },
  { path: 'sign-up', component: SignUp, canActivate: [signedOut] },
  {
    path: 'projects',
    component: ProjectsPage,
    canActivate: [signedIn],
    resolve: { failed: failure((ask) => ask(calls.projects.list.request())) },
  },
  {
    path: 'projects/:id',
    component: ProjectPage,
    canActivate: [signedIn],
    resolve: {
      failed: failure((ask, { params, queryParams: { search, assignee } }) =>
        Promise.all([ask(projectOf(params['id'])), ask(tasksOf(params['id'], text(search), text(assignee)))]),
      ),
    },
  },
  {
    path: 'projects/:id/settings',
    component: SettingsPage,
    canActivate: [signedIn],
    resolve: { failed: failure((ask, { params }) => ask(projectOf(params['id']))) },
  },
  {
    path: 'tasks/:id',
    component: TaskPage,
    canActivate: [signedIn],
    resolve: {
      failed: failure(async (ask, { params }) => {
        const task = await ask(calls.tasks.get.request({ params: { id: params['id'] } }))
        return ask(projectOf(task.projectId))
      }),
    },
  },
  { path: '**', component: Failure, canActivate: [signedIn], resolve: { failed: missing } },
]

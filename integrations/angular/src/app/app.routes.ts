import type { Routes } from '@angular/router'
import { SignIn, SignUp } from './account'
import { missing, signedIn, signedOut } from './loading'
import { Failure } from './page'
import { ProjectPage } from './project'
import { ProjectsPage } from './projects'
import { SettingsPage } from './settings'
import { TaskPage } from './task'

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'projects' },
  { path: 'sign-in', component: SignIn, canActivate: [signedOut] },
  { path: 'sign-up', component: SignUp, canActivate: [signedOut] },
  { path: 'projects', component: ProjectsPage, canActivate: [signedIn] },
  { path: 'projects/:id', component: ProjectPage, canActivate: [signedIn] },
  { path: 'projects/:id/settings', component: SettingsPage, canActivate: [signedIn] },
  { path: 'tasks/:id', component: TaskPage, canActivate: [signedIn] },
  { path: '**', component: Failure, canActivate: [signedIn], resolve: { failed: missing } },
]

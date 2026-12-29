import { Component, inject } from '@angular/core'
import { Router, RouterLink, RouterOutlet } from '@angular/router'
import { action } from 'torioki/angular'
import { sentenceOf } from './action-form'
import { api } from './api'
import { Session } from './session'

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterOutlet],
  template: `
    <header class="top">
      <div>
        <a routerLink="/projects" class="brand">Tracker</a>
        @if (session.user(); as user) {
          <span class="muted">{{ user.name }}</span>
          <button type="button" class="quiet slim" [disabled]="signOut.pending" (click)="signOut.run()">Sign out</button>
          @if (signOut.error) {
            <span class="error" role="alert">{{ sentenceOf(signOut.error) }}</span>
          }
        } @else {
          <a routerLink="/sign-in">Sign in</a>
        }
      </div>
    </header>
    <main><router-outlet /></main>
  `,
})
export class App {
  private readonly router = inject(Router)
  protected readonly session = inject(Session)

  protected readonly sentenceOf = sentenceOf

  protected readonly signOut = action(api, async () => {
    await this.session.leave()
    await this.router.navigateByUrl('/sign-in')
    await this.session.forget()
  })
}

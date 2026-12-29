import { Component, inject, input } from '@angular/core'
import { Router, RouterLink } from '@angular/router'
import { ActionForm } from './action-form'
import { pageTitle } from './page'
import { Session } from './session'

/** Signing in and signing up. */
@Component({
  selector: 'app-account-form',
  imports: [ActionForm],
  template: `
    <form class="stack" [run]="enter" [label]="kind() === 'sign-up' ? 'Sign up' : 'Sign in'">
      @if (kind() === 'sign-up') {
        <label>Name <input name="name" autocomplete="name" required></label>
      }
      <label>Email <input name="email" type="email" autocomplete="email" required></label>
      <label>
        Password
        <input
          name="password"
          type="password"
          minlength="8"
          [attr.autocomplete]="kind() === 'sign-up' ? 'new-password' : 'current-password'"
          required
        >
      </label>
    </form>
  `,
})
export class AccountForm {
  private readonly session = inject(Session)
  private readonly router = inject(Router)
  readonly kind = input.required<'sign-in' | 'sign-up'>()

  protected readonly enter = async (form: FormData) => {
    await this.session.enter(this.kind(), Object.fromEntries(form))
    await this.router.navigateByUrl('/projects')
  }
}

@Component({
  selector: 'app-sign-in',
  imports: [AccountForm, RouterLink],
  template: `
    <div class="panel narrow stack">
      <h1>Sign in</h1>
      <app-account-form kind="sign-in" />
      <p class="small muted">No account yet? <a routerLink="/sign-up">Sign up</a></p>
    </div>
  `,
})
export class SignIn {
  constructor() {
    pageTitle(() => 'Sign in')
  }
}

@Component({
  selector: 'app-sign-up',
  imports: [AccountForm, RouterLink],
  template: `
    <div class="panel narrow stack">
      <h1>Sign up</h1>
      <app-account-form kind="sign-up" />
      <p class="small muted">Already have an account? <a routerLink="/sign-in">Sign in</a></p>
    </div>
  `,
})
export class SignUp {
  constructor() {
    pageTitle(() => 'Sign up')
  }
}

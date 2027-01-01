import { Component, ElementRef, inject, input } from '@angular/core'
import { action } from 'getby.js/angular'
import { ClientError, messageOf } from 'tracker-api/client'
import { api } from './api'

/** What a failed `action` says to the user. */
export const sentenceOf = (error: unknown) =>
  error instanceof ClientError ? messageOf(error) : 'Something went wrong'

/** A form that changes something through the API. It shows what the API says when it refuses. */
@Component({
  selector: 'form[run]',
  // `post`: if somebody is faster than the JavaScript, the values do not end up in the URL.
  host: { method: 'post', '(submit)': 'send($event)' },
  template: `
    <ng-content />
    @if (work.error) {
      <p class="error" role="alert">{{ sentenceOf(work.error) }}</p>
    }
    <button type="submit" [class]="button()" [disabled]="work.pending">{{ label() }}</button>
  `,
})
export class ActionForm {
  readonly run = input.required<(form: FormData) => Promise<unknown>>()
  readonly label = input.required<string>()
  readonly button = input('')
  /** Empty the fields after a success. For a form that adds something. */
  readonly resets = input(false)

  private readonly form = inject<ElementRef<HTMLFormElement>>(ElementRef).nativeElement
  protected readonly sentenceOf = sentenceOf
  protected readonly work = action(api, async (values: FormData) => {
    await this.run()(values)
    if (this.resets()) this.form.reset()
  })

  protected send(event: Event) {
    event.preventDefault()
    return this.work.run(new FormData(this.form))
  }
}

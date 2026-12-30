import { Component, ElementRef, inject, input } from '@angular/core';
import { Submission } from 'tracker-client/submission.rune';

/** A form that changes something through the API. It shows what the API says when it refuses. */
@Component({
  selector: 'form[run]',
  host: { method: 'post', '(submit)': 'send($event)' },
  template: `
    <ng-content />
    @if (work.message) {
      <p class="error" role="alert">{{ work.message }}</p>
    }
    <button type="submit" [class]="button()" [disabled]="work.pending">{{ label() }}</button>
  `,
})
export class ActionForm {
  readonly run = input.required<(form: FormData) => Promise<unknown>>();
  readonly label = input.required<string>();
  readonly button = input('');
  /** Empty the fields after a success. For a form that adds something. */
  readonly resets = input(false);

  private readonly form = inject<ElementRef<HTMLFormElement>>(ElementRef).nativeElement;
  // `run` is read at each click: that of a task has the version which the page shows then.
  protected readonly work = new Submission((form: FormData) => this.run()(form));

  protected async send(event: Event) {
    event.preventDefault();
    if ((await this.work.run(new FormData(this.form))) && this.resets()) this.form.reset();
  }
}

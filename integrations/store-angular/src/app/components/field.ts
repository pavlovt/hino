import { Component, input } from '@angular/core';
import { $derived } from '@re-runes/angular';
import type { Refusal } from 'store-client/client';

/** A field of the account's pages. A component forwards no attributes, so each one that is used is an input. */
@Component({
  selector: 'app-field',
  host: { style: 'display: contents' },
  template: `
    <div class="field">
      <label [htmlFor]="name()">{{ label() }}</label>
      <input
        [id]="name()"
        [name]="name()"
        [type]="type()"
        [required]="required()"
        [defaultValue]="value()"
        [attr.autocomplete]="autocomplete() ?? null"
        [attr.inputmode]="inputmode() ?? null"
        [attr.min]="min() ?? null"
        [attr.maxlength]="maxlength() ?? null"
        [attr.accept]="accept() ?? null"
        [attr.aria-invalid]="problem() ? true : null"
        [attr.aria-describedby]="described || null"
      />
      @if (hint()) {
        <small [id]="name() + '-hint'">{{ hint() }}</small>
      }
      @if (problem()) {
        <span class="problem" [id]="name() + '-problem'">{{ problem() }}</span>
      }
    </div>
  `,
})
export class Field {
  label = input.required<string>();
  name = input.required<string>();
  type = input('text');
  value = input('');
  required = input(false);
  hint = input<string>();
  /** What is wrong with the value. */
  problem = input<string | undefined>();
  autocomplete = input<string>();
  inputmode = input<string>();
  min = input<number>();
  maxlength = input<number>();
  accept = input<string>();
  // `.by`, or ngc, which does not compile runes, takes this for a read of the inputs before they have a value.
  described = $derived.by(() =>
    [this.hint() && `${this.name()}-hint`, this.problem() && `${this.name()}-problem`].filter(Boolean).join(' '),
  );
}

/** What was refused, above a form of the shop. */
@Component({
  selector: 'app-refused',
  host: { style: 'display: contents' },
  template: `
    @if (refusal(); as refusal) {
      <div class="problem" role="alert">
        <p>{{ refusal.message }}</p>
        @for (issue of refusal.issues; track issue.path) {
          <p>{{ issue.message }}</p>
        }
      </div>
    }
  `,
})
export class Refused {
  refusal = input.required<Refusal | undefined>();
}

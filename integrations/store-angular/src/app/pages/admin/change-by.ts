import { Component, input } from '@angular/core';

/** The field of one variant, for `readStock`. */
@Component({
  selector: 'app-change-by',
  host: { style: 'display: contents' },
  template: `<input type="number" step="1" [name]="'by:' + variant().id" [attr.aria-label]="'Change the stock of ' + variant().sku + ' by'" />`,
})
export class ChangeBy {
  variant = input.required<{ id: string; sku: string }>();
}

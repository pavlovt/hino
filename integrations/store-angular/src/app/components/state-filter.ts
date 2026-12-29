import { Component, input } from '@angular/core';
import { stateNames } from '../format';
import { shop } from 'store-client/shop.rune';
import { orderStates } from 'store-client/orders.rune';

/** The form above a list of orders, of the account and of the admin. */
@Component({
  selector: 'app-state-filter',
  host: { style: 'display: contents' },
  template: `
    <form class="filters" method="get">
      <!-- New boxes for a new address, so that they show what it says. -->
      @for (search of [router.url.search]; track search) {
        <fieldset>
          <legend>State of the order</legend>
          @for (status of orderStates; track status) {
            <label class="check">
              <input type="checkbox" name="status" [value]="status" [defaultChecked]="chosen().includes(status)" />
              {{ stateNames[status] }}
            </label>
          }
        </fieldset>
      }
      <button>Filter</button>
    </form>
  `,
})
export class StateFilter {
  chosen = input.required<readonly string[]>();
  router = shop.router;
  orderStates = orderStates;
  stateNames = stateNames;
}

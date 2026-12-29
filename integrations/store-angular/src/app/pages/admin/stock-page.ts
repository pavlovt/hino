import { Component } from '@angular/core';
import { $derived } from '@re-runes/angular';
import { Field } from '../../components/field';
import { Title } from '../../components/title';
import { changeStock } from 'store-client/admin-actions';
import { withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import { AdminPage, AdminRefused } from './admin-page';
import { ChangeBy } from './change-by';
import { readStock } from './stock-form';

@Component({
  selector: 'app-stock',
  imports: [AdminRefused, ChangeBy],
  host: { style: 'display: contents' },
  template: `
    @if (form.done) {
      <p class="done" role="status">The stock was changed.</p>
    }
    <app-admin-refused [refusal]="form.refusal" />
    @if (list?.items?.length) {
      <p class="quiet">Products found: {{ list!.total }}. The least stock first.</p>
      <form (submit)="send($event)" [attr.aria-busy]="products.loading">
        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">SKU</th>
                <th scope="col">Price</th>
                <th scope="col">Stock</th>
                <th scope="col">Change by</th>
              </tr>
            </thead>
            @for (product of list!.items; track product.id) {
              <tbody>
                @for (variant of product.variants; track variant.id; let first = $first) {
                  <tr>
                    @if (first) {
                      <th scope="rowgroup" [attr.rowspan]="product.variants.length">
                        <a [href]="'/admin/products/' + product.id">{{ product.name }}</a>
                        <small>{{ product.category.name }}</small>
                        @if (!product.published) {
                          <small>Not published</small>
                        }
                      </th>
                    }
                    <td>{{ variant.sku }}</td>
                    <td>{{ session.money(variant.price) }}</td>
                    <td>{{ variant.stock }}</td>
                    <td><app-change-by [variant]="variant" /></td>
                  </tr>
                }
              </tbody>
            }
          </table>
        </div>
        <button [disabled]="form.pending">Change the stock</button>
      </form>
    } @else {
      <p>No products to show.</p>
    }
    @if (list?.next) {
      <p><a [href]="more">More</a></p>
    }
  `,
})
export class Stock {
  products = shop.admin.products;
  session = shop.session;
  form = new Submission();
  list = $derived.by(() => this.products.current?.admin?.products);

  get more() {
    return shop.router.url.pathname + withParams(shop.router.url, { after: this.list!.next! });
  }

  async send(event: Event) {
    event.preventDefault();
    const element = event.currentTarget as HTMLFormElement;
    const changes = readStock(new FormData(element));
    if (typeof changes === 'string') return this.form.refuse(changes);
    // Emptied, so that no change is sent again.
    if (await this.form.run(() => changeStock(changes))) element.reset();
  }
}

/** `/admin`: the products with the least stock first. */
@Component({
  selector: 'app-stock-page',
  imports: [AdminPage, Field, Stock, Title],
  host: { style: 'display: contents' },
  template: `
    <app-admin-page [on]="products">
      <ng-template>
        <app-title text="Products | Admin | Hino Store" />
        <h1>Products</h1>
        <form class="filters" method="get">
          <!-- New fields for a new address, so that they show what it says. -->
          @for (search of [router.url.search]; track search) {
            <app-field label="Name or SKU" name="text" type="search" [value]="filter.text" />
            <app-field label="Stock at most" name="maxStock" type="number" [min]="0" [value]="'' + (filter.maxStock ?? '')" />
            <div class="field">
              <label for="published">In the store</label>
              <select id="published" name="published">
                <option value="">All</option>
                <option value="yes" [defaultSelected]="filter.published === 'yes'">Published</option>
                <option value="no" [defaultSelected]="filter.published === 'no'">Not published</option>
              </select>
            </div>
          }
          <button>Filter</button>
        </form>
        <!-- A new one for a new address: neither a message nor a change that was typed goes with it. -->
        @for (search of [router.url.search]; track search) {
          <app-stock />
        }
      </ng-template>
    </app-admin-page>
  `,
})
export class StockPage {
  router = shop.router;
  products = shop.admin.products;

  get filter() {
    return shop.admin.filter();
  }
}

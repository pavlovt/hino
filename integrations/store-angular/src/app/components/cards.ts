import { Component, input } from '@angular/core';
import type { Card } from 'store-documents/catalogue';
import { formatRating } from '../format';
import { shop } from 'store-client/shop.rune';

@Component({
  selector: 'app-cards',
  host: { style: 'display: contents' },
  template: `
    <ul class="cards">
      @for (product of items(); track product.id) {
        <li>
          <article class="card">
            @if (product.photo) {
              <img [src]="product.photo.url" [alt]="product.photo.alt" width="400" height="400" loading="lazy" />
            } @else {
              <div class="no-photo" aria-hidden="true">No photo</div>
            }
            @if (product.badge) {
              <span class="badge">{{ product.badge }}</span>
            }
            @if (heading() === 'h2') {
              <h2><a [href]="'/products/' + product.slug">{{ product.name }}</a></h2>
            } @else {
              <h3><a [href]="'/products/' + product.slug">{{ product.name }}</a></h3>
            }
            <p>from {{ session.money(product.priceFrom) }}</p>
            @if (product.rating !== null) {
              <p class="quiet">{{ formatRating(product.rating) }}</p>
            }
            @if (!product.inStock) {
              <p class="quiet">Sold out</p>
            }
          </article>
        </li>
      }
    </ul>
  `,
})
export class Cards {
  items = input.required<readonly Card[]>();
  heading = input<'h2' | 'h3'>('h3');
  session = shop.session;
  formatRating = formatRating;
}

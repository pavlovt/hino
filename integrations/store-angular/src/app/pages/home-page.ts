import { Component } from '@angular/core';
import { Cards } from '../components/cards';
import { Title } from '../components/title';
import { Waiting } from '../components/waiting';
import { shop } from 'store-client/shop.rune';

@Component({
  selector: 'app-home-page',
  imports: [Cards, Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    @if (home.current; as answer) {
      <app-title text="Hino Store" />
      <h1>Hino Store</h1>
      <!-- A part that failed is null, and the others are shown: see the resource in shop.rune.ts. -->
      @if (answer.errors.length > 0) {
        <p class="problem" role="alert">
          A part of this page could not be loaded.
          <button class="plain" (click)="again()">Try again</button>
        </p>
      }
      @if (answer.data?.newest?.items; as items) {
        <section aria-labelledby="newest-title">
          <h2 id="newest-title">New in the store</h2>
          <app-cards [items]="items" />
          <p><a href="/products">All products</a></p>
        </section>
      }
      @if (answer.data?.bestRated?.items; as items) {
        <section aria-labelledby="rated-title">
          <h2 id="rated-title">Best rated</h2>
          <app-cards [items]="items" />
          <p><a href="/products?sort=RATING">More by rating</a></p>
        </section>
      }
      @for (category of answer.data?.categories; track category.slug) {
        @if (category.products?.items; as items) {
          <section [attr.aria-labelledby]="category.slug + '-title'">
            <h2 [id]="category.slug + '-title'"><a [href]="'/categories/' + category.slug">{{ category.name }}</a></h2>
            <app-cards [items]="items" />
          </section>
        }
      }
    } @else {
      <app-waiting [on]="home" />
    }
  `,
})
export class HomePage {
  home = shop.home;

  again() {
    void this.home.refetch();
  }
}

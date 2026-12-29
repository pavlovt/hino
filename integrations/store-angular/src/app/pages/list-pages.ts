// `/products`, `/categories/:slug` and `/search`: one resource, `catalogue.list`, with the address in its source.
import { Component, input } from '@angular/core';
import { $derived } from '@re-runes/angular';
import type { CardPage } from 'store-documents/catalogue';
import { Cards } from '../components/cards';
import { Title } from '../components/title';
import { NotFound, Waiting } from '../components/waiting';
import { readFilters, SORTS, withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';

@Component({
  selector: 'app-chips',
  host: { style: 'display: contents' },
  template: `
    <ul class="chips" [attr.aria-label]="label()">
      @for (category of categories(); track category.slug) {
        <li><a [href]="'/categories/' + category.slug">{{ category.name }}</a></li>
      }
    </ul>
  `,
})
export class Chips {
  label = input.required<string>();
  categories = input.required<readonly { slug: string; name: string }[]>();
}

/** The filters, the cards and the link to the next page. */
@Component({
  selector: 'app-listing',
  imports: [Cards],
  host: { style: 'display: contents' },
  template: `
    <form class="filters" method="get" role="search" aria-label="Filter the products">
      <!-- New fields for a new address, so that they show what it says. The button stays, and the focus on it. -->
      @for (search of [router.url.search]; track search) {
        @if (words()) {
          <label>Words <input type="search" name="q" [defaultValue]="typed.text" /></label>
        } @else {
          <input type="hidden" name="q" [value]="typed.text" />
        }
        <label>Price from <input inputmode="decimal" name="min" [defaultValue]="typed.min" /></label>
        <label>Price to <input inputmode="decimal" name="max" [defaultValue]="typed.max" /></label>
        <label>
          Rating
          <select name="rating">
            <option value="">Any</option>
            @for (n of [4, 3, 2]; track n) {
              <option [value]="n" [defaultSelected]="typed.rating === '' + n">{{ n }} stars or more</option>
            }
          </select>
        </label>
        <label class="check">
          <input type="checkbox" name="stock" value="1" [defaultChecked]="typed.stock" />
          <span>In stock</span>
        </label>
        <label>
          Sort
          <select name="sort">
            @for (sort of sorts; track sort.value) {
              <option [value]="sort.value" [defaultSelected]="typed.sort === sort.value">{{ sort.label }}</option>
            }
          </select>
        </label>
      }
      <button>Show</button>
    </form>
    @for (problem of filters.problems; track problem) {
      <p class="problem" role="alert">{{ problem }}</p>
    }
    @if (list.error) {
      <!-- The cards below are those of the last address that was answered. -->
      <p class="problem" role="alert">
        The products could not be loaded.
        <button class="plain" (click)="again()">Try again</button>
      </p>
    }
    @if (products()?.items?.length) {
      <div [attr.aria-busy]="list.loading">
        <p class="quiet" role="status">{{ products()!.total }} products</p>
        <app-cards [items]="products()!.items" heading="h2" />
      </div>
    } @else {
      <p>No product matches.</p>
    }
    <p>
      @if (router.url.searchParams.has('after')) {
        <a [href]="first">First page</a>
      }
      @if (products()?.next) {
        {{ ' ' }}<a [href]="more" rel="next">More</a>
      }
    </p>
  `,
})
export class Listing {
  products = input.required<CardPage | null | undefined>();
  /** False where the page has a search box of its own. */
  words = input(true);
  router = shop.router;
  list = shop.catalogue.list;
  sorts = SORTS;
  filters = $derived.by(() => readFilters(this.router.url.searchParams));

  get typed() {
    return this.filters.typed;
  }

  get first() {
    return this.router.url.pathname + withParams(this.router.url, { after: null });
  }

  get more() {
    return this.router.url.pathname + withParams(this.router.url, { after: this.products()!.next! });
  }

  again() {
    void this.list.refetch();
  }
}

@Component({
  selector: 'app-products-page',
  imports: [Listing, Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    <app-title text="All products - Hino Store" />
    <h1>All products</h1>
    @if (list.current && list.current.of === undefined) {
      <app-listing [products]="list.current.products" />
    } @else {
      <app-waiting [on]="list" />
    }
  `,
})
export class ProductsPage {
  list = shop.catalogue.list;
}

@Component({
  selector: 'app-category-page',
  imports: [Chips, Listing, NotFound, Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    <!-- \`keepPrevious\` shows the last list, which can be the one of another category. -->
    @if (list.current?.of !== slug()) {
      <app-waiting [on]="list" />
    } @else if (list.current!.category; as category) {
      <app-title [text]="category.name + ' - Hino Store'" />
      <nav class="crumbs" aria-label="You are here">
        <ol>
          <li><a href="/products">All products</a></li>
          @if (category.parent) {
            <li><a [href]="'/categories/' + category.parent.slug">{{ category.parent.name }}</a></li>
          }
        </ol>
      </nav>
      <h1>{{ category.name }}</h1>
      @if (category.description) {
        <p>{{ category.description }}</p>
      }
      @if (category.children.length > 0) {
        <app-chips [label]="'Parts of ' + category.name" [categories]="category.children" />
      }
      <app-listing [products]="list.current!.products" />
    } @else {
      <app-not-found message="There is no such category" />
    }
  `,
})
export class CategoryPage {
  slug = input.required<string>();
  list = shop.catalogue.list;
}

@Component({
  selector: 'app-search-page',
  imports: [Chips, Listing, Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    <app-title text="Search - Hino Store" />
    <h1>{{ text ? 'Search for "' + text + '"' : 'Search' }}</h1>
    @if (categories.length > 0) {
      <app-chips label="Categories of this name" [categories]="categories" />
    }
    @if (list.current && list.current.of === undefined) {
      <app-listing [products]="list.current.products" [words]="false" />
    } @else {
      <app-waiting [on]="list" />
    }
  `,
})
export class SearchPage {
  list = shop.catalogue.list;
  categories = $derived.by(() =>
    (shop.catalogue.found.current?.suggestions ?? []).filter((one) => one.__typename === 'Category'),
  );

  get text() {
    return shop.router.url.searchParams.get('q')?.trim();
  }
}

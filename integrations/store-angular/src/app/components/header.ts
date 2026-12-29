import { Component } from '@angular/core';
import { $derived, $effect } from '@re-runes/angular';
import { signOut } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';

@Component({
  selector: 'app-search-box',
  host: { style: 'display: contents' },
  template: `
    <div class="suggest">
      <form action="/search" method="get" role="search">
        <label>
          Search the store
          <!-- A new field for a new text in the address. -->
          @for (asked of [router.url.searchParams.get('q') ?? '']; track asked) {
            <input
              type="search"
              name="q"
              autocomplete="off"
              [defaultValue]="asked"
              (input)="type($event)"
              (keydown.escape)="search.close()"
            />
          }
        </label>
        <button>Search</button>
      </form>
      <p class="unseen" role="status">{{ found.length > 0 ? found.length + ' suggestions below' : '' }}</p>
      @if (found.length > 0) {
        <ul class="suggestions">
          @for (suggestion of found; track suggestion.__typename + ' ' + suggestion.slug) {
            <li>
              @if (suggestion.__typename === 'Product') {
                <a [href]="'/products/' + suggestion.slug">{{ suggestion.name }}</a>
              } @else {
                <a [href]="'/categories/' + suggestion.slug">{{ suggestion.name }} <span class="quiet">(category)</span></a>
              }
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class SearchBox {
  router = shop.router;
  search = shop.search;

  get found() {
    return this.search.found;
  }

  constructor() {
    // Closed by every navigation.
    $effect(() => {
      if (this.router.url.href) this.search.close();
    });
  }

  type(event: Event) {
    this.search.type((event.target as HTMLInputElement).value);
  }
}

@Component({
  selector: 'app-header',
  imports: [SearchBox],
  host: { style: 'display: contents' },
  template: `
    <header class="site">
      <a class="name" href="/">Hino Store</a>
      <app-search-box />
      <div class="account">
        @if (session.viewer; as viewer) {
          <a id="viewer" href="/account">{{ viewer.name }}</a>
          @if (viewer.role === 'ADMIN') {
            <a href="/admin">Admin</a>
          }
          <form (submit)="leave($event)">
            <button [disabled]="leaving.pending">Sign out</button>
          </form>
        } @else if (!failed) {
          <a href="/sign-in">Sign in</a>
        }
        <a id="cart" href="/cart">{{ failed ? 'Cart' : 'Cart (' + session.cartCount + ')' }}</a>
      </div>
      @if (session.viewer && leaving.refusal) {
        <p class="problem" role="alert">{{ leaving.refusal.message }} You may still be signed in.</p>
      }
      @if (failed) {
        <p class="problem" role="alert">
          Your account, the prices and the categories could not be loaded.
          <button class="plain" (click)="again()">Try again</button>
        </p>
      }
      <nav aria-label="Categories">
        <ul>
          @for (category of session.layout.current?.categories; track category.slug) {
            <li><a [href]="'/categories/' + category.slug">{{ category.name }}</a></li>
          }
        </ul>
      </nav>
    </header>
  `,
})
export class Header {
  session = shop.session;
  leaving = new Submission();
  // Then it is not known who is here, what is in the cart and in which currency the prices are.
  failed = $derived(this.session.layout.error !== undefined && !this.session.layout.current);

  leave(event: Event) {
    event.preventDefault();
    void this.leaving.run(signOut);
  }

  again() {
    void this.session.layout.refetch();
  }
}

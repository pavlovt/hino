import { $state } from '@re-runes/vue';
import { resource, type Resource } from '@re-runes/vue/reactivity';
import type { ResultOf } from 'gql.tada';
import { Catalogue as CatalogueQuery, Suggestions, type CardPage } from 'store-documents/catalogue';
import { gql } from '../client';
import { readFilters } from './filters';
import { products } from './groups';
import type { Router } from './router.rune';

export type Listed = {
  /** The category that was asked for. `keepPrevious` shows the last list, and does not say whose it is. */
  of: string | undefined;
  category: ResultOf<typeof CatalogueQuery>['category'];
  products: CardPage | null | undefined;
};

/** The lists of products and the search. */
export class Catalogue {
  router: Router;
  // `/products`, `/search` and `/categories/:slug`. Each page of each filter is a key of its own.
  list: Resource<Listed>;
  // `/search`: the categories of that name come from the suggestions.
  found: Resource<ResultOf<typeof Suggestions>>;

  constructor(router: Router) {
    this.router = router;
    this.list = resource(
      () => {
        const { pathname, searchParams } = this.router.url;
        const category = this.router.match('/categories/');
        if (category === undefined && pathname !== '/products' && pathname !== '/search') return undefined;
        return { ...readFilters(searchParams).args, category, inCategory: category !== undefined };
      },
      async (variables, { signal }): Promise<Listed> => {
        const { category, products } = await gql.send(CatalogueQuery, variables, { signal });
        return { of: variables.category, category, products: category ? category.products : products };
      },
      { staleTime: 30_000, keepPrevious: true, name: 'list', groups: [products] },
    );
    this.found = resource(
      () => {
        const text = this.router.url.searchParams.get('q')?.trim();
        return this.router.url.pathname === '/search' && text ? { text } : undefined;
      },
      (variables, { signal }) => gql.send(Suggestions, variables, { signal }),
      { staleTime: 30_000, name: 'found', groups: [products] },
    );
  }
}

/** The search box of the header: what it suggests while somebody types. */
export class SearchBox {
  /** What the suggestions are for: the text, a moment after the last key. */
  asked = $state('');
  #suggested: Resource<ResultOf<typeof Suggestions>> = resource(
    () => (this.asked ? { text: this.asked } : undefined),
    (variables, { signal }) => gql.send(Suggestions, variables, { signal }),
    { staleTime: 30_000, name: 'suggestions', groups: [products] },
  );
  #timer: ReturnType<typeof setTimeout> | undefined;

  get found() {
    return this.asked ? (this.#suggested.current?.suggestions ?? []) : [];
  }

  type(typed: string) {
    this.close();
    const text = typed.trim();
    if (text.length >= 2) this.#timer = setTimeout(() => (this.asked = text), 200);
  }

  close() {
    clearTimeout(this.#timer);
    this.asked = '';
  }
}

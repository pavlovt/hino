// The address of the page as state. The filters, the page of a list and the product are all in it, so the sources of
// the resources read it. re-runes has no router: `searchParam` is for one parameter of a page without one.
import { $state } from '@re-runes/react';

export class Router {
  url = $state.raw(new URL(window.location.href));

  /** Goes to an address of the shop, which may be relative to this one. */
  go(to: string, { replace = false } = {}) {
    const url = new URL(to, this.url);
    window.history[replace || url.href === this.url.href ? 'replaceState' : 'pushState'](null, '', url);
    this.url = url;
    if (!url.hash) window.scrollTo(0, 0);
    // After React has rendered the page.
    else requestAnimationFrame(() => document.getElementById(url.hash.slice(1))?.scrollIntoView());
  }

  /** After Back and Forward. */
  sync() {
    this.url = new URL(window.location.href);
  }

  /** `match('/products/')` is the slug in `/products/linen-shirt`, and undefined on any other page. */
  match(prefix: string): string | undefined {
    const { pathname } = this.url;
    const rest = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
    if (rest === '' || rest.includes('/')) return undefined;
    try {
      return decodeURIComponent(rest);
    } catch {
      return undefined;
    }
  }
}

// The address of the page as state. The filters, the page of a list and the product are all in it, so the sources of
// the resources read it. re-runes has no router: `searchParam` is for one parameter of a page without one.
import { $state } from '@re-runes/angular';

export class Router {
  url = $state.raw(new URL(window.location.href));
  #leaving = new Set<() => void>();

  /**
   * Renders what the address names now. Angular renders in a later task, and two navigations before it (away and back
   * again) would keep the old component, with what was typed into it. `main.ts` sets it.
   */
  render = () => {};

  /**
   * `told` runs when the address becomes that of another page, before anything of the new one reads a resource. A
   * component is destroyed later than that. Returns what stops it.
   */
  onLeave(told: () => void): () => void {
    this.#leaving.add(told);
    return () => void this.#leaving.delete(told);
  }

  #become(url: URL) {
    if (url.pathname !== this.url.pathname) for (const told of this.#leaving) told();
    this.url = url;
    // Not at once: `go()` may be called while Angular renders, which it does not do twice at a time.
    queueMicrotask(() => this.render());
  }

  /** Goes to an address of the shop, which may be relative to this one. */
  go(to: string, { replace = false } = {}) {
    const url = new URL(to, this.url);
    window.history[replace || url.href === this.url.href ? 'replaceState' : 'pushState'](null, '', url);
    this.#become(url);
    if (!url.hash) window.scrollTo(0, 0);
    // After Angular has rendered the page, which it does in a later task.
    else setTimeout(() => requestAnimationFrame(() => document.getElementById(url.hash.slice(1))?.scrollIntoView()));
  }

  /** After Back and Forward. */
  sync() {
    this.#become(new URL(window.location.href));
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

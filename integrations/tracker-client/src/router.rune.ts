// The address of the page as state. The project, the task and the filters are in it, so the sources of the queries read
// it: when the address leads away, they give nothing, and the request that runs is stopped. In every framework alike,
// whenever that one takes the component away.
import { $state } from '@re-runes/core/runes';

export class Router {
  url = $state.raw(new URL(window.location.href));

  /** Goes to an address of the app, which may be relative to this one. */
  go(to: string, { replace = false } = {}) {
    const url = new URL(to, this.url);
    window.history[replace || url.href === this.url.href ? 'replaceState' : 'pushState'](null, '', url);
    this.url = url;
    window.scrollTo(0, 0);
  }

  /** After Back and Forward. */
  sync() {
    this.url = new URL(window.location.href);
  }

  /**
   * `match('/projects/', '/settings')` is the id in `/projects/7/settings`, and undefined on any other page. An id that
   * cannot be decoded is none.
   */
  match(prefix: string, suffix = ''): string | undefined {
    const { pathname } = this.url;
    if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return undefined;
    const id = pathname.slice(prefix.length, pathname.length - suffix.length);
    if (id === '' || id.includes('/')) return undefined;
    try {
      return decodeURIComponent(id);
    } catch {
      return undefined;
    }
  }
}

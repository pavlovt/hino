import { $effect } from '@re-runes/angular';

/** The title of the page. Made in a field of the component of a page. */
export function useTitle(title: () => string | undefined) {
  $effect(() => {
    document.title = title() ?? 'Tracker';
  });
}

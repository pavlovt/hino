import { $effect } from '@re-runes/vue';

/** The title of the page. Vue has no `<title>` in a template. */
export function useTitle(title: () => string | undefined) {
  $effect(() => {
    document.title = title() ?? 'Tracker';
  });
}

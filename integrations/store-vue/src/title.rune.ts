import { $effect } from '@re-runes/vue';

/** The title of the page, while the component that calls this is there. Vue has no `<title>` in a template. */
export function useTitle(title: () => string | undefined) {
  $effect(() => {
    const text = title();
    if (!text) return;
    document.title = text;
    return () => {
      document.title = '';
    };
  });
}

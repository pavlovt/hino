// What the pages of sign-in and sign-up share.

/** Where to go after a sign-in: a path of this site only, so that a link cannot send the visitor elsewhere. */
export function safeNext(next: string | null) {
  const base = 'http://store.invalid';
  const url = next && URL.canParse(next, base) ? new URL(next, base) : undefined;
  if (url?.origin !== base) return '/';
  const path = url.pathname + url.search + url.hash;
  // `/.//host` becomes the path `//host`, which a browser reads as another site.
  return path.startsWith('//') ? '/' : path;
}

export function typedIn(event: Event) {
  const form = new FormData(event.target as HTMLFormElement);
  return (name: string) => String(form.get(name) ?? '');
}

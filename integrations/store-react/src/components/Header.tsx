import { $effect, useFactory } from '@re-runes/react';
import { signOut } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';

export function Header() {
  const { session } = shop;
  const { viewer, layout } = session;
  // Then it is not known who is here, what is in the cart and in which currency the prices are.
  const leaving = useFactory(() => new Submission());
  const failed = layout.error !== undefined && !layout.current;

  return (
    <header className="site">
      <a className="name" href="/">
        Hino Store
      </a>
      <SearchBox />
      <div className="account">
        {viewer ? (
          <>
            <a id="viewer" href="/account">
              {viewer.name}
            </a>
            {viewer.role === 'ADMIN' && <a href="/admin">Admin</a>}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void leaving.run(signOut);
              }}
            >
              <button disabled={leaving.pending}>Sign out</button>
            </form>
          </>
        ) : (
          !failed && <a href="/sign-in">Sign in</a>
        )}
        <a id="cart" href="/cart">
          {failed ? 'Cart' : `Cart (${session.cartCount})`}
        </a>
      </div>
      {viewer && leaving.refusal && (
        <p className="problem" role="alert">
          {leaving.refusal.message} You may still be signed in.
        </p>
      )}
      {failed && (
        <p className="problem" role="alert">
          Your account, the prices and the categories could not be loaded.{' '}
          <button className="plain" onClick={() => void layout.refetch()}>
            Try again
          </button>
        </p>
      )}
      <nav aria-label="Categories">
        <ul>
          {layout.current?.categories?.map((category) => (
            <li key={category.slug}>
              <a href={`/categories/${category.slug}`}>{category.name}</a>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}

function SearchBox() {
  const { router, search } = shop;
  const { href, searchParams } = router.url;
  const asked = searchParams.get('q') ?? '';
  const { found } = search;

  // Closed by every navigation.
  $effect(() => {
    if (href) search.close();
  });

  return (
    <div className="suggest">
      <form action="/search" method="get" role="search">
        <label>
          Search the store
          <input
            key={asked}
            type="search"
            name="q"
            autoComplete="off"
            defaultValue={asked}
            onInput={(event) => search.type(event.currentTarget.value)}
            onKeyDown={(event) => event.key === 'Escape' && search.close()}
          />
        </label>
        <button>Search</button>
      </form>
      <p className="unseen" role="status">
        {found.length > 0 ? `${found.length} suggestions below` : ''}
      </p>
      {found.length > 0 && (
        <ul className="suggestions">
          {found.map((suggestion) => (
            <li key={`${suggestion.__typename} ${suggestion.slug}`}>
              {suggestion.__typename === 'Product' ? (
                <a href={`/products/${suggestion.slug}`}>{suggestion.name}</a>
              ) : (
                <a href={`/categories/${suggestion.slug}`}>
                  {suggestion.name} <span className="quiet">(category)</span>
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

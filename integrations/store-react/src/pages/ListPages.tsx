// `/products`, `/categories/:slug` and `/search`: one resource, `catalogue.list`, with the address in its source.
import { Fragment } from 'react';
import { Cards } from '../components/ProductCard';
import { NotFound, Waiting } from '../components/Waiting';
import type { CardPage } from 'store-documents/catalogue';
import { readFilters, SORTS, withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';

export function ProductsPage() {
  const { list } = shop.catalogue;
  return (
    <>
      <title>All products - Hino Store</title>
      <h1>All products</h1>
      {list.current && list.current.of === undefined ? <Listing products={list.current.products} /> : <Waiting on={list} />}
    </>
  );
}

export function CategoryPage({ slug }: { slug: string }) {
  const { list } = shop.catalogue;
  // `keepPrevious` shows the last list, which can be the one of another category.
  if (list.current?.of !== slug) return <Waiting on={list} />;
  const { category, products } = list.current;
  if (!category) return <NotFound message="There is no such category" />;

  return (
    <>
      <title>{`${category.name} - Hino Store`}</title>
      <nav className="crumbs" aria-label="You are here">
        <ol>
          <li>
            <a href="/products">All products</a>
          </li>
          {category.parent && (
            <li>
              <a href={`/categories/${category.parent.slug}`}>{category.parent.name}</a>
            </li>
          )}
        </ol>
      </nav>
      <h1>{category.name}</h1>
      {category.description && <p>{category.description}</p>}
      {category.children.length > 0 && <Chips label={`Parts of ${category.name}`} categories={category.children} />}
      <Listing products={products} />
    </>
  );
}

export function SearchPage() {
  const { list, found } = shop.catalogue;
  const text = shop.router.url.searchParams.get('q')?.trim();
  const categories = (found.current?.suggestions ?? []).filter((one) => one.__typename === 'Category');
  return (
    <>
      <title>Search - Hino Store</title>
      <h1>{text ? `Search for "${text}"` : 'Search'}</h1>
      {categories.length > 0 && <Chips label="Categories of this name" categories={categories} />}
      {list.current && list.current.of === undefined ? (
        <Listing products={list.current.products} words={false} />
      ) : (
        <Waiting on={list} />
      )}
    </>
  );
}

function Chips({ label, categories }: { label: string; categories: readonly { slug: string; name: string }[] }) {
  return (
    <ul className="chips" aria-label={label}>
      {categories.map((category) => (
        <li key={category.slug}>
          <a href={`/categories/${category.slug}`}>{category.name}</a>
        </li>
      ))}
    </ul>
  );
}

type ListingProps = {
  products: CardPage | null | undefined;
  /** False where the page has a search box of its own. */
  words?: boolean;
};

/** The filters, the cards and the link to the next page. */
function Listing({ products, words = true }: ListingProps) {
  const { url } = shop.router;
  const { list } = shop.catalogue;
  const { typed, problems } = readFilters(url.searchParams);

  return (
    <>
      <form className="filters" method="get" role="search" aria-label="Filter the products">
        {/* New fields for a new address, so that they show what it says. The button stays, and the focus on it. */}
        <Fragment key={url.search}>
          {words ? (
            <label>
              Words
              <input type="search" name="q" defaultValue={typed.text} />
            </label>
          ) : (
            <input type="hidden" name="q" value={typed.text} />
          )}
          <label>
            Price from
            <input inputMode="decimal" name="min" defaultValue={typed.min} />
          </label>
          <label>
            Price to
            <input inputMode="decimal" name="max" defaultValue={typed.max} />
          </label>
          <label>
            Rating
            <select name="rating" defaultValue={typed.rating}>
              <option value="">Any</option>
              {[4, 3, 2].map((n) => (
                <option key={n} value={n}>
                  {n} stars or more
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" name="stock" value="1" defaultChecked={typed.stock} />
            <span>In stock</span>
          </label>
          <label>
            Sort
            <select name="sort" defaultValue={typed.sort}>
              {SORTS.map((sort) => (
                <option key={sort.value} value={sort.value}>
                  {sort.label}
                </option>
              ))}
            </select>
          </label>
        </Fragment>
        <button>Show</button>
      </form>
      {problems.map((problem) => (
        <p key={problem} className="problem" role="alert">
          {problem}
        </p>
      ))}
      {list.error ? (
        // The cards below are those of the last address that was answered.
        <p className="problem" role="alert">
          The products could not be loaded.{' '}
          <button className="plain" onClick={() => void list.refetch()}>
            Try again
          </button>
        </p>
      ) : null}
      {products && products.items.length > 0 ? (
        <div aria-busy={list.loading}>
          <p className="quiet" role="status">
            {products.total} products
          </p>
          <Cards items={products.items} heading="h2" />
        </div>
      ) : (
        <p>No product matches.</p>
      )}
      <p>
        {url.searchParams.has('after') && <a href={withParams(url, { after: null })}>First page</a>}{' '}
        {products?.next && (
          <a href={withParams(url, { after: products.next })} rel="next">
            More
          </a>
        )}
      </p>
    </>
  );
}

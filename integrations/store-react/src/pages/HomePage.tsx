import type { ReactNode } from 'react';
import { Cards } from '../components/ProductCard';
import { Waiting } from '../components/Waiting';
import type { Card } from 'store-documents/catalogue';
import { shop } from 'store-client/shop.rune';

export function HomePage() {
  const { home } = shop;
  if (!home.current) return <Waiting on={home} />;
  // A part that failed is null, and the others are shown: see `home` in shop.rune.ts.
  const { data, errors } = home.current;

  return (
    <>
      <title>Hino Store</title>
      <h1>Hino Store</h1>
      {errors.length > 0 && (
        <p className="problem" role="alert">
          A part of this page could not be loaded.{' '}
          <button className="plain" onClick={() => void home.refetch()}>
            Try again
          </button>
        </p>
      )}
      <Section id="newest" title="New in the store" items={data?.newest?.items}>
        <p>
          <a href="/products">All products</a>
        </p>
      </Section>
      <Section id="rated" title="Best rated" items={data?.bestRated?.items}>
        <p>
          <a href="/products?sort=RATING">More by rating</a>
        </p>
      </Section>
      {data?.categories?.map(({ slug, name, products }) => (
        <Section key={slug} id={slug} title={<a href={`/categories/${slug}`}>{name}</a>} items={products?.items} />
      ))}
    </>
  );
}

type SectionProps = { id: string; title: ReactNode; items: readonly Card[] | undefined; children?: ReactNode };

function Section({ id, title, items, children }: SectionProps) {
  if (!items) return null;
  return (
    <section aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      <Cards items={items} />
      {children}
    </section>
  );
}

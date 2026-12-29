import { formatRating } from '../format';
import type { Card } from 'store-documents/catalogue';
import { shop } from 'store-client/shop.rune';

function ProductCard({ product, heading: Heading }: { product: Card; heading: 'h2' | 'h3' }) {
  const { session } = shop;
  return (
    <article className="card">
      {product.photo ? (
        <img src={product.photo.url} alt={product.photo.alt} width={400} height={400} loading="lazy" />
      ) : (
        <div className="no-photo" aria-hidden="true">
          No photo
        </div>
      )}
      {product.badge && <span className="badge">{product.badge}</span>}
      <Heading>
        <a href={`/products/${product.slug}`}>{product.name}</a>
      </Heading>
      <p>from {session.money(product.priceFrom)}</p>
      {product.rating !== null && <p className="quiet">{formatRating(product.rating)}</p>}
      {!product.inStock && <p className="quiet">Sold out</p>}
    </article>
  );
}

export function Cards({ items, heading = 'h3' }: { items: readonly Card[]; heading?: 'h2' | 'h3' }) {
  return (
    <ul className="cards">
      {items.map((product) => (
        <li key={product.id}>
          <ProductCard product={product} heading={heading} />
        </li>
      ))}
    </ul>
  );
}

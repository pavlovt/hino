import type { FormEvent } from 'react';
import { $effect, useFactory } from '@re-runes/react';
import { Refused } from '../components/Field';
import { Cards } from '../components/ProductCard';
import { NotFound, Waiting } from '../components/Waiting';
import { formatDate, formatOptions, formatRating } from '../format';
import { issueAt } from 'store-client/client';
import { addReview, addToCart, signInFirst } from 'store-client/actions';
import { whole, withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { STARS } from 'store-client/product.rune';
import { Submission } from 'store-client/submission.rune';

export function ProductPage({ slug }: { slug: string }) {
  const { product: store, session } = shop;
  const { details } = store;
  const adding = useFactory(() => new Submission());

  const product = details.current?.product;
  const id = product?.id;
  // It writes each event into `store.stock`, whose events it does not read: only another product subscribes again.
  $effect(() => (id === undefined ? undefined : store.stock.watch(id)));
  $effect(() => store.applyStock());

  if (!details.current) return <Waiting on={details} />;
  if (!product) return <NotFound message="There is no such product" />;

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const variantId = String(form.get('variantId') ?? '');
    const quantity = whole(String(form.get('quantity') ?? ''));
    if (!variantId) return adding.refuse('Choose one of the variants');
    if (quantity === undefined) return adding.refuse('A quantity is a whole number, such as 2');
    await adding.run(() => addToCart({ variantId, quantity }));
  }

  const { category } = product;
  // The variant that the form starts with: the first in stock.
  const chosen = product.variants.find((variant) => variant.stock > 0)?.id;

  return (
    <>
      <title>{`${product.name} - Hino Store`}</title>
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
          <li>
            <a href={`/categories/${category.slug}`}>{category.name}</a>
          </li>
        </ol>
      </nav>
      <div className="product">
        <div>
          {product.photos.length === 0 ? (
            <div className="no-photo">No photo</div>
          ) : (
            <ul className="photos">
              {product.photos.map((photo) => (
                <li key={photo.id}>
                  <img src={photo.url} alt={photo.alt} width={photo.width} height={photo.height} />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          {product.badge && <span className="badge">{product.badge}</span>}
          <h1>{product.name}</h1>
          {product.rating !== null && (
            <p>
              <a href="#reviews">
                {formatRating(product.rating)}, {product.reviewCount} reviews
              </a>
            </p>
          )}
          <p>from {session.money(product.priceFrom)}</p>
          <p>{product.description}</p>

          {adding.done && (
            <p className="notice" role="status">
              It is in your cart. <a href="/cart">Go to the cart</a>
            </p>
          )}
          <Refused refusal={adding.refusal} />
          <form onSubmit={(event) => void add(event)}>
            <fieldset className="variants">
              <legend>Variant</legend>
              {product.variants.map((variant) => (
                <label key={variant.id}>
                  <input
                    type="radio"
                    name="variantId"
                    value={variant.id}
                    required
                    disabled={variant.stock === 0}
                    defaultChecked={variant.id === chosen}
                  />
                  <span>{formatOptions(variant.options) || 'Standard'}</span>
                  <strong>{session.money(variant.price)}</strong>
                  <span className="quiet">
                    {variant.stock === 0 ? 'Sold out' : variant.stock <= 5 ? `Only ${variant.stock} left` : 'In stock'}
                  </span>
                </label>
              ))}
            </fieldset>
            {product.inStock ? (
              <div className="inline">
                <label>
                  Quantity
                  <input type="number" name="quantity" min={1} max={999} required defaultValue={1} />
                </label>
                <button disabled={adding.pending}>Add to cart</button>
              </div>
            ) : (
              <p>This product is sold out.</p>
            )}
          </form>
        </div>
      </div>

      <Reviews slug={slug} />

      {product.related.length > 0 && (
        <section aria-labelledby="related-title">
          <h2 id="related-title">Related products</h2>
          <Cards items={product.related} />
        </section>
      )}
    </>
  );
}

function Reviews({ slug }: { slug: string }) {
  const { product: store, router } = shop;
  const { details, reviews: chosenOnes } = store;
  const { after, stars } = store.chosenReviews();
  const sending = useFactory(() => new Submission());
  if (!details.current?.product) return null;

  const { product, viewer } = details.current;
  const chosen = after !== undefined || stars !== undefined;
  const page = chosen ? chosenOnes.current?.product?.reviews : product.reviews;

  return (
    <section id="reviews" aria-labelledby="reviews-title">
      <h2 id="reviews-title">Reviews ({product.reviewCount})</h2>
      {sending.done && (
        <p className="notice" role="status">
          Thank you. Your review is saved.
        </p>
      )}
      {product.reviewCount > 0 && (
        <form className="inline" method="get" action="#reviews">
          {/* A new field for a new address, so that it shows what it says. */}
          <label key={router.url.search}>
            Stars
            <select name="stars" defaultValue={stars ?? ''}>
              <option value="">All</option>
              {STARS.map((n) => (
                <option key={n} value={n}>
                  {n === 5 ? '5' : `${n} or more`}
                </option>
              ))}
            </select>
          </label>
          <button className="second">Show</button>
        </form>
      )}
      {chosen && !page ? <Waiting on={chosenOnes} /> : null}
      {page?.items.length === 0 && <p>There are no reviews to show.</p>}
      {page?.items.map((review) => (
        <article key={review.id} className="review">
          <h3>{review.title}</h3>
          <p className="quiet">
            {formatRating(review.rating)}, by {review.author?.name ?? 'a former customer'}, {formatDate(review.createdAt)}
          </p>
          {review.text && <p>{review.text}</p>}
        </article>
      ))}
      {page?.next && (
        <p>
          <a href={`${withParams(router.url, { after: page.next })}#reviews`}>More reviews</a>
        </p>
      )}
      {after !== undefined && (
        <p>
          <a href={`/products/${slug}#reviews`}>Back to the newest reviews</a>
        </p>
      )}

      <h3>Write a review</h3>
      {!viewer ? (
        <p>
          <a href={signInFirst(`/products/${slug}`)}>Sign in to write a review</a>
        </p>
      ) : product.viewerCanReview ? (
        <ReviewForm slug={slug} productId={product.id} sending={sending} />
      ) : (
        <p>You can review a product after you have bought it, and only once.</p>
      )}
    </section>
  );
}

function ReviewForm({ slug, productId, sending }: { slug: string; productId: string; sending: Submission }) {
  const problems = {
    rating: issueAt(sending.refusal, 'input.rating'),
    title: issueAt(sending.refusal, 'input.title'),
    text: issueAt(sending.refusal, 'input.text'),
  };

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      productId,
      // 0 when none was chosen: the store says what is wrong with it.
      rating: whole(String(form.get('rating') ?? '')) ?? 0,
      title: String(form.get('title') ?? ''),
      text: String(form.get('text') ?? ''),
    };
    void sending.run(() => addReview(slug, input));
  }

  return (
    <>
      {sending.refusal && (
        <p className="problem" role="alert">
          {sending.refusal.message}
        </p>
      )}
      <p className="quiet">Who has bought the product can review it, once.</p>
      <form className="fields" onSubmit={send}>
        <label>
          Stars
          <select name="rating" required aria-invalid={problems.rating ? true : undefined}>
            <option value="">Choose</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {problems.rating && <span className="problem">{problems.rating}</span>}
        <label>
          Title
          <input name="title" maxLength={120} required aria-invalid={problems.title ? true : undefined} />
        </label>
        {problems.title && <span className="problem">{problems.title}</span>}
        <label>
          Your review (not needed)
          <textarea name="text" maxLength={5000} aria-invalid={problems.text ? true : undefined} />
        </label>
        {problems.text && <span className="problem">{problems.text}</span>}
        <button disabled={sending.pending}>Send review</button>
      </form>
    </>
  );
}

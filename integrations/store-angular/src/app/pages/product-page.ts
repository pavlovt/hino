import { Component, input } from '@angular/core';
import { $derived, $effect } from '@re-runes/angular';
import { Cards } from '../components/cards';
import { Refused } from '../components/field';
import { Title } from '../components/title';
import { NotFound, Waiting } from '../components/waiting';
import { issueAt } from 'store-client/client';
import { formatDate, formatOptions, formatRating } from '../format';
import { addReview, addToCart, signInFirst } from 'store-client/actions';
import { whole, withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { STARS } from 'store-client/product.rune';
import { Submission } from 'store-client/submission.rune';

@Component({
  selector: 'app-review-form',
  host: { style: 'display: contents' },
  template: `
    @if (sending().refusal; as refusal) {
      <p class="problem" role="alert">{{ refusal.message }}</p>
    }
    <p class="quiet">Who has bought the product can review it, once.</p>
    <form class="fields" (submit)="send($event)">
      <label>
        Stars
        <select name="rating" required [attr.aria-invalid]="problem('rating') ? true : null">
          <option value="">Choose</option>
          @for (n of [5, 4, 3, 2, 1]; track n) {
            <option [value]="n">{{ n }}</option>
          }
        </select>
      </label>
      @if (problem('rating')) {
        <span class="problem">{{ problem('rating') }}</span>
      }
      <label>
        Title
        <input name="title" maxlength="120" required [attr.aria-invalid]="problem('title') ? true : null" />
      </label>
      @if (problem('title')) {
        <span class="problem">{{ problem('title') }}</span>
      }
      <label>
        Your review (not needed)
        <textarea name="text" maxlength="5000" [attr.aria-invalid]="problem('text') ? true : null"></textarea>
      </label>
      @if (problem('text')) {
        <span class="problem">{{ problem('text') }}</span>
      }
      <button [disabled]="sending().pending">Send review</button>
    </form>
  `,
})
export class ReviewForm {
  slug = input.required<string>();
  productId = input.required<string>();
  sending = input.required<Submission>();

  problem(field: 'rating' | 'title' | 'text') {
    return issueAt(this.sending().refusal, `input.${field}`);
  }

  send(event: Event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const values = {
      productId: this.productId(),
      // 0 when none was chosen: the store says what is wrong with it.
      rating: whole(String(form.get('rating') ?? '')) ?? 0,
      title: String(form.get('title') ?? ''),
      text: String(form.get('text') ?? ''),
    };
    const slug = this.slug();
    void this.sending().run(() => addReview(slug, values));
  }
}

@Component({
  selector: 'app-reviews',
  imports: [ReviewForm, Waiting],
  host: { style: 'display: contents' },
  template: `
    @if (details.current; as answer) {
      @if (answer.product; as product) {
        <section id="reviews" aria-labelledby="reviews-title">
          <h2 id="reviews-title">Reviews ({{ product.reviewCount }})</h2>
          @if (sending.done) {
            <p class="notice" role="status">Thank you. Your review is saved.</p>
          }
          @if (product.reviewCount > 0) {
            <form class="inline" method="get" [attr.action]="router.url.pathname + '#reviews'">
              <!-- A new field for a new address, so that it shows what it says. -->
              @for (search of [router.url.search]; track search) {
                <label>
                  Stars
                  <select name="stars">
                    <option value="">All</option>
                    @for (n of stars; track n) {
                      <option [value]="n" [defaultSelected]="chosen.stars === n">{{ n === 5 ? '5' : n + ' or more' }}</option>
                    }
                  </select>
                </label>
              }
              <button class="second">Show</button>
            </form>
          }
          @let page = isChosen ? others.current?.product?.reviews : product.reviews;
          @if (isChosen && !page) {
            <app-waiting [on]="others" />
          }
          @if (page?.items?.length === 0) {
            <p>There are no reviews to show.</p>
          }
          @for (review of page?.items; track review.id) {
            <article class="review">
              <h3>{{ review.title }}</h3>
              <p class="quiet">
                {{ formatRating(review.rating) }}, by {{ review.author?.name ?? 'a former customer' }},
                {{ formatDate(review.createdAt) }}
              </p>
              @if (review.text) {
                <p>{{ review.text }}</p>
              }
            </article>
          }
          @if (page?.next) {
            <p><a [href]="moreOf(page.next)">More reviews</a></p>
          }
          @if (chosen.after !== undefined) {
            <p><a [href]="'/products/' + slug() + '#reviews'">Back to the newest reviews</a></p>
          }

          <h3>Write a review</h3>
          @if (!answer.viewer) {
            <p><a [href]="signInFirst('/products/' + slug())">Sign in to write a review</a></p>
          } @else if (product.viewerCanReview) {
            <app-review-form [slug]="slug()" [productId]="product.id" [sending]="sending" />
          } @else {
            <p>You can review a product after you have bought it, and only once.</p>
          }
        </section>
      }
    }
  `,
})
export class Reviews {
  slug = input.required<string>();
  router = shop.router;
  details = shop.product.details;
  others = shop.product.reviews;
  sending = new Submission();
  stars = STARS;
  formatDate = formatDate;
  formatRating = formatRating;
  signInFirst = signInFirst;

  get chosen() {
    return shop.product.chosenReviews();
  }

  get isChosen() {
    const { after, stars } = this.chosen;
    return after !== undefined || stars !== undefined;
  }

  moreOf(next: string) {
    return `${this.router.url.pathname}${withParams(this.router.url, { after: next })}#reviews`;
  }
}

@Component({
  selector: 'app-product-page',
  imports: [Cards, NotFound, Refused, Reviews, Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    @if (!details.current) {
      <app-waiting [on]="details" />
    } @else if (details.current?.product; as product) {
      <app-title [text]="product.name + ' - Hino Store'" />
      <nav class="crumbs" aria-label="You are here">
        <ol>
          <li><a href="/products">All products</a></li>
          @if (product.category.parent; as parent) {
            <li><a [href]="'/categories/' + parent.slug">{{ parent.name }}</a></li>
          }
          <li><a [href]="'/categories/' + product.category.slug">{{ product.category.name }}</a></li>
        </ol>
      </nav>
      <div class="product">
        <div>
          @if (product.photos.length === 0) {
            <div class="no-photo">No photo</div>
          } @else {
            <ul class="photos">
              @for (photo of product.photos; track photo.id) {
                <li><img [src]="photo.url" [alt]="photo.alt" [width]="photo.width" [height]="photo.height" /></li>
              }
            </ul>
          }
        </div>
        <div>
          @if (product.badge) {
            <span class="badge">{{ product.badge }}</span>
          }
          <h1>{{ product.name }}</h1>
          @if (product.rating !== null) {
            <p>
              <a [href]="'/products/' + slug() + '#reviews'">
                {{ formatRating(product.rating) }}, {{ product.reviewCount }} reviews
              </a>
            </p>
          }
          <p>from {{ session.money(product.priceFrom) }}</p>
          <p>{{ product.description }}</p>

          @if (adding.done) {
            <p class="notice" role="status">It is in your cart. <a href="/cart">Go to the cart</a></p>
          }
          <app-refused [refusal]="adding.refusal" />
          <form (submit)="add($event)">
            <fieldset class="variants">
              <legend>Variant</legend>
              @for (variant of product.variants; track variant.id) {
                <label>
                  <input
                    type="radio"
                    name="variantId"
                    [value]="variant.id"
                    required
                    [disabled]="variant.stock === 0"
                    [defaultChecked]="variant.id === firstInStock"
                  />
                  <span>{{ formatOptions(variant.options) || 'Standard' }}</span>
                  <strong>{{ session.money(variant.price) }}</strong>
                  <span class="quiet">{{
                    variant.stock === 0 ? 'Sold out' : variant.stock <= 5 ? 'Only ' + variant.stock + ' left' : 'In stock'
                  }}</span>
                </label>
              }
            </fieldset>
            @if (product.inStock) {
              <div class="inline">
                <label>Quantity <input type="number" name="quantity" min="1" max="999" required [defaultValue]="'1'" /></label>
                <button [disabled]="adding.pending">Add to cart</button>
              </div>
            } @else {
              <p>This product is sold out.</p>
            }
          </form>
        </div>
      </div>

      <app-reviews [slug]="slug()" />

      @if (product.related.length > 0) {
        <section aria-labelledby="related-title">
          <h2 id="related-title">Related products</h2>
          <app-cards [items]="product.related" />
        </section>
      }
    } @else {
      <app-not-found message="There is no such product" />
    }
  `,
})
export class ProductPage {
  slug = input.required<string>();
  session = shop.session;
  details = shop.product.details;
  adding = new Submission();
  formatOptions = formatOptions;
  formatRating = formatRating;
  /** Only this, so that the effect below subscribes again for another product and not for every answer. */
  id = $derived.by(() => this.details.current?.product?.id);

  constructor() {
    $effect(() => (this.id === undefined ? undefined : shop.product.stock.watch(this.id)));
    $effect(() => shop.product.applyStock());
  }

  /** The variant that the form starts with: the first in stock. */
  get firstInStock() {
    return this.details.current?.product?.variants.find((variant) => variant.stock > 0)?.id;
  }

  async add(event: Event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const variantId = String(form.get('variantId') ?? '');
    const quantity = whole(String(form.get('quantity') ?? ''));
    if (!variantId) return this.adding.refuse('Choose one of the variants');
    if (quantity === undefined) return this.adding.refuse('A quantity is a whole number, such as 2');
    await this.adding.run(() => addToCart({ variantId, quantity }));
  }
}

<script setup lang="ts">
import { $derived, $effect } from '@re-runes/vue';
import Cards from '../components/Cards.vue';
import NotFound from '../components/NotFound.vue';
import Refused from '../components/Refused.vue';
import Waiting from '../components/Waiting.vue';
import { formatOptions, formatRating } from '../format';
import { addToCart } from 'store-client/actions';
import { whole } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import { useTitle } from '../title.rune';
import Reviews from './Reviews.vue';

defineProps<{ slug: string }>();
const { product: store, session } = shop;
const { details } = store;
const adding = new Submission();

const product = $derived(details.current?.product);
const id = $derived(product?.id);
// The variant that the form starts with: the first in stock.
const chosen = $derived(product?.variants.find((variant) => variant.stock > 0)?.id);
useTitle(() => (product ? `${product.name} - Hino Store` : undefined));

// It writes each event into `store.stock`, whose events it does not read: only another product subscribes again.
$effect(() => (id === undefined ? undefined : store.stock.watch(id)));
$effect(() => store.applyStock());

async function add(event: Event) {
  const form = new FormData(event.target as HTMLFormElement);
  const variantId = String(form.get('variantId') ?? '');
  const quantity = whole(String(form.get('quantity') ?? ''));
  if (!variantId) return adding.refuse('Choose one of the variants');
  if (quantity === undefined) return adding.refuse('A quantity is a whole number, such as 2');
  await adding.run(() => addToCart({ variantId, quantity }));
}
</script>

<template>
  <Waiting v-if="!details.current" :on="details" />
  <NotFound v-else-if="!product" message="There is no such product" />
  <template v-else>
    <nav class="crumbs" aria-label="You are here">
      <ol>
        <li><a href="/products">All products</a></li>
        <li v-if="product.category.parent">
          <a :href="`/categories/${product.category.parent.slug}`">{{ product.category.parent.name }}</a>
        </li>
        <li><a :href="`/categories/${product.category.slug}`">{{ product.category.name }}</a></li>
      </ol>
    </nav>
    <div class="product">
      <div>
        <div v-if="product.photos.length === 0" class="no-photo">No photo</div>
        <ul v-else class="photos">
          <li v-for="photo in product.photos" :key="photo.id">
            <img :src="photo.url" :alt="photo.alt" :width="photo.width" :height="photo.height" />
          </li>
        </ul>
      </div>
      <div>
        <span v-if="product.badge" class="badge">{{ product.badge }}</span>
        <h1>{{ product.name }}</h1>
        <p v-if="product.rating !== null">
          <a href="#reviews">{{ formatRating(product.rating) }}, {{ product.reviewCount }} reviews</a>
        </p>
        <p>from {{ session.money(product.priceFrom) }}</p>
        <p>{{ product.description }}</p>

        <p v-if="adding.done" class="notice" role="status">It is in your cart. <a href="/cart">Go to the cart</a></p>
        <Refused :refusal="adding.refusal" />
        <form @submit.prevent="add">
          <fieldset class="variants">
            <legend>Variant</legend>
            <label v-for="variant in product.variants" :key="variant.id">
              <input
                type="radio"
                name="variantId"
                :value="variant.id"
                required
                :disabled="variant.stock === 0"
                :checked.attr="variant.id === chosen || undefined"
              />
              <span>{{ formatOptions(variant.options) || 'Standard' }}</span>
              <strong>{{ session.money(variant.price) }}</strong>
              <span class="quiet">{{
                variant.stock === 0 ? 'Sold out' : variant.stock <= 5 ? `Only ${variant.stock} left` : 'In stock'
              }}</span>
            </label>
          </fieldset>
          <div v-if="product.inStock" class="inline">
            <label>
              Quantity
              <input type="number" name="quantity" min="1" max="999" required :value.attr="1" />
            </label>
            <button :disabled="adding.pending">Add to cart</button>
          </div>
          <p v-else>This product is sold out.</p>
        </form>
      </div>
    </div>

    <Reviews :slug="slug" />

    <section v-if="product.related.length > 0" aria-labelledby="related-title">
      <h2 id="related-title">Related products</h2>
      <Cards :items="product.related" />
    </section>
  </template>
</template>

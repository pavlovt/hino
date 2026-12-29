<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import Waiting from '../components/Waiting.vue';
import { formatDate, formatRating } from '../format';
import { signInFirst } from 'store-client/actions';
import { withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { STARS } from 'store-client/product.rune';
import { Submission } from 'store-client/submission.rune';
import ReviewForm from './ReviewForm.vue';

defineProps<{ slug: string }>();
const { product: store, router } = shop;
const { details, reviews } = store;
const sending = new Submission();

const asked = $derived(store.chosenReviews());
const chosen = $derived(asked.after !== undefined || asked.stars !== undefined);
const product = $derived(details.current?.product);
const page = $derived(chosen ? reviews.current?.product?.reviews : product?.reviews);
</script>

<template>
  <section v-if="product" id="reviews" aria-labelledby="reviews-title">
    <h2 id="reviews-title">Reviews ({{ product.reviewCount }})</h2>
    <p v-if="sending.done" class="notice" role="status">Thank you. Your review is saved.</p>
    <form v-if="product.reviewCount > 0" class="inline" method="get" action="#reviews">
      <!-- A new field for a new address, so that it shows what it says. -->
      <label :key="router.url.search">
        Stars
        <select name="stars">
          <option value="">All</option>
          <option v-for="n in STARS" :key="n" :value="n" :selected.attr="asked.stars === n || undefined">
            {{ n === 5 ? '5' : `${n} or more` }}
          </option>
        </select>
      </label>
      <button class="second">Show</button>
    </form>
    <Waiting v-if="chosen && !page" :on="reviews" />
    <p v-if="page?.items.length === 0">There are no reviews to show.</p>
    <article v-for="review in page?.items" :key="review.id" class="review">
      <h3>{{ review.title }}</h3>
      <p class="quiet">
        {{ formatRating(review.rating) }}, by {{ review.author?.name ?? 'a former customer' }},
        {{ formatDate(review.createdAt) }}
      </p>
      <p v-if="review.text">{{ review.text }}</p>
    </article>
    <p v-if="page?.next"><a :href="`${withParams(router.url, { after: page.next })}#reviews`">More reviews</a></p>
    <p v-if="asked.after !== undefined"><a :href="`/products/${slug}#reviews`">Back to the newest reviews</a></p>

    <h3>Write a review</h3>
    <p v-if="!details.current?.viewer"><a :href="signInFirst(`/products/${slug}`)">Sign in to write a review</a></p>
    <ReviewForm v-else-if="product.viewerCanReview" :slug="slug" :product-id="product.id" :sending="sending" />
    <p v-else>You can review a product after you have bought it, and only once.</p>
  </section>
</template>

<script setup lang="ts">
import { issueAt } from 'store-client/client';
import { addReview } from 'store-client/actions';
import { whole } from 'store-client/filters';
import type { Submission } from 'store-client/submission.rune';

const props = defineProps<{ slug: string; productId: string; sending: Submission }>();
const problem = (name: string) => issueAt(props.sending.refusal, `input.${name}`);

function send(event: Event) {
  const form = new FormData(event.target as HTMLFormElement);
  const input = {
    productId: props.productId,
    // 0 when none was chosen: the store says what is wrong with it.
    rating: whole(String(form.get('rating') ?? '')) ?? 0,
    title: String(form.get('title') ?? ''),
    text: String(form.get('text') ?? ''),
  };
  void props.sending.run(() => addReview(props.slug, input));
}
</script>

<template>
  <p v-if="sending.refusal" class="problem" role="alert">{{ sending.refusal.message }}</p>
  <p class="quiet">Who has bought the product can review it, once.</p>
  <form class="fields" @submit.prevent="send">
    <label>
      Stars
      <select name="rating" required :aria-invalid="problem('rating') ? true : undefined">
        <option value="">Choose</option>
        <option v-for="n in [5, 4, 3, 2, 1]" :key="n" :value="n">{{ n }}</option>
      </select>
    </label>
    <span v-if="problem('rating')" class="problem">{{ problem('rating') }}</span>
    <label>
      Title
      <input name="title" maxlength="120" required :aria-invalid="problem('title') ? true : undefined" />
    </label>
    <span v-if="problem('title')" class="problem">{{ problem('title') }}</span>
    <label>
      Your review (not needed)
      <textarea name="text" maxlength="5000" :aria-invalid="problem('text') ? true : undefined" />
    </label>
    <span v-if="problem('text')" class="problem">{{ problem('text') }}</span>
    <button :disabled="sending.pending">Send review</button>
  </form>
</template>

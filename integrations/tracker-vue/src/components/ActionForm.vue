<script setup lang="ts">
// A form that changes something through the API. It shows what the API says when it refuses.
import { Submission } from 'tracker-client/submission.rune';

const props = defineProps<{
  run: (form: FormData) => Promise<unknown>;
  submit: string;
  button?: string;
  /** Empty the fields after a success. For a form that adds something. */
  resets?: boolean;
}>();

// `props.run` is read at each click: that of a task has the version which the page shows then.
const work = new Submission((form: FormData) => props.run(form));

async function send(event: Event) {
  const form = event.currentTarget as HTMLFormElement;
  if ((await work.run(new FormData(form))) && props.resets) form.reset();
}
</script>

<template>
  <form method="post" @submit.prevent="send">
    <slot />
    <p v-if="work.message" class="error" role="alert">{{ work.message }}</p>
    <button type="submit" :class="button" :disabled="work.pending">{{ submit }}</button>
  </form>
</template>

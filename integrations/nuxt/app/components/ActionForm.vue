<script setup lang="ts">
// A form that changes something through the API. It shows what the API says when it refuses.
import { messageOf, type TrackerClient } from 'tracker-api/client'

const props = defineProps<{
  run: (api: TrackerClient, form: FormData) => Promise<unknown>
  submit: string
  button?: string
  /** Empty the fields after a success. For a form that adds something. */
  resets?: boolean
}>()

const { $api } = useNuxtApp()
const error = ref('')
const pending = ref(false)

async function send(event: Event) {
  const form = event.currentTarget as HTMLFormElement
  pending.value = true
  error.value = ''
  try {
    await props.run($api, new FormData(form))
    if (props.resets) form.reset()
    // Everything that the page has loaded is loaded again, so it shows the change.
    await refreshNuxtData()
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <!-- `post`: if somebody is faster than the JavaScript, the values do not end up in the URL. -->
  <form method="post" @submit.prevent="send">
    <slot />
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <button type="submit" :class="button" :disabled="pending">{{ submit }}</button>
  </form>
</template>

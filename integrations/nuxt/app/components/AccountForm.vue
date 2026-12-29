<script setup lang="ts">
// Signing in and signing up. better-auth sets the cookie in its answer.
import api from '~/torioki'

const props = defineProps<{ kind: 'sign-in' | 'sign-up' }>()

const client = useClient(api)
const name = ref('')
const email = ref('')
const password = ref('')
const error = ref('')
const pending = ref(false)
const label = props.kind === 'sign-up' ? 'Sign up' : 'Sign in'

async function submit() {
  pending.value = true
  const result =
    props.kind === 'sign-up'
      ? await authClient.signUp.email({ name: name.value, email: email.value, password: password.value })
      : await authClient.signIn.email({ email: email.value, password: password.value })
  pending.value = false
  if (result.error) {
    error.value = result.error.message ?? 'That did not work'
    return
  }
  // Nothing that was loaded for somebody else stays.
  await client.invalidate()
  await loadUser()
  await navigateTo('/projects')
}
</script>

<template>
  <form class="stack" method="post" @submit.prevent="submit">
    <label v-if="kind === 'sign-up'">Name <input v-model="name" name="name" autocomplete="name" required ></label>
    <label>Email <input v-model="email" name="email" type="email" autocomplete="email" required ></label>
    <label>
      Password
      <input
        v-model="password"
        name="password"
        type="password"
        minlength="8"
        :autocomplete="kind === 'sign-up' ? 'new-password' : 'current-password'"
        required
      >
    </label>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <button type="submit" :disabled="pending">{{ label }}</button>
  </form>
</template>

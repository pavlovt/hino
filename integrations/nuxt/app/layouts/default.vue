<script setup lang="ts">
import api from '~/torioki'

const user = useUser()
const client = useClient(api)
const failed = ref(false)

async function signOut() {
  failed.value = false
  // better-auth's client gives what went wrong, and throws only when there was no answer.
  const { error } = await authClient.signOut().catch((error: unknown) => ({ error }))
  if (error) {
    failed.value = true
    return
  }
  user.value = null
  await client.invalidate('/api/me')
  await navigateTo('/sign-in')
  // After the page has gone, which would ask again. Nothing stays for the next person.
  await client.invalidate()
}
</script>

<template>
  <div>
    <header class="top">
      <div>
        <NuxtLink to="/" class="brand">Tracker</NuxtLink>
        <template v-if="user">
          <span class="muted">{{ user.name }}</span>
          <button type="button" class="quiet slim" @click="signOut">Sign out</button>
          <span v-if="failed" class="error" role="alert">That did not work. You may still be signed in.</span>
        </template>
        <NuxtLink v-else to="/sign-in">Sign in</NuxtLink>
      </div>
    </header>
    <main><slot /></main>
  </div>
</template>

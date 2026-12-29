<script setup lang="ts">
import api from '~/torioki'

const user = useUser()
const client = useClient(api)

async function signOut() {
  await authClient.signOut()
  user.value = null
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
        </template>
        <NuxtLink v-else to="/sign-in">Sign in</NuxtLink>
      </div>
    </header>
    <main><slot /></main>
  </div>
</template>

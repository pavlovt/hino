<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const missing = computed(() => props.error.status === 404)

// Leaving the error page: the error has to be cleared, or it stays.
const leave = () => clearError({ redirect: '/' })
</script>

<template>
  <NuxtLayout>
    <h1>{{ missing ? 'Not found' : 'Something went wrong' }}</h1>
    <p v-if="missing">There is no such page, or it belongs to a project that you are not a member of.</p>
    <p v-else>Try again in a moment.</p>
    <a href="/projects" @click.prevent="leave">Your projects</a>
  </NuxtLayout>
</template>

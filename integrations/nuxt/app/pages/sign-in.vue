<script setup lang="ts">
useHead({ title: 'Sign in' })
</script>

<template>
  <div class="panel narrow stack">
    <h1>Sign in</h1>
    <AccountForm kind="sign-in" />
    <p class="small muted">No account yet? <NuxtLink to="/sign-up">Sign up</NuxtLink></p>
  </div>
</template>

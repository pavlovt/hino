<script setup lang="ts">
useHead({ title: 'Sign up' })
</script>

<template>
  <div class="panel narrow stack">
    <h1>Sign up</h1>
    <AccountForm kind="sign-up" />
    <p class="small muted">You have an account? <NuxtLink to="/sign-in">Sign in</NuxtLink></p>
  </div>
</template>

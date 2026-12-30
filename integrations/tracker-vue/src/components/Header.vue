<script setup lang="ts">
import { Submission } from 'tracker-client/submission.rune';
import { tracker } from 'tracker-client/tracker.rune';

const { session } = tracker;
const leaving = new Submission(session.leave);
</script>

<template>
  <header class="top">
    <div>
      <a href="/" class="brand">Tracker</a>
      <template v-if="session.user">
        <span class="muted">{{ session.user.name }}</span>
        <button type="button" class="quiet slim" :disabled="leaving.pending" @click="leaving.run()">Sign out</button>
        <span v-if="leaving.message" class="error" role="alert">That did not work. You may still be signed in.</span>
      </template>
      <!-- Nothing while it is not known who is here. -->
      <a v-else-if="session.user === null" href="/sign-in">Sign in</a>
    </div>
  </header>
</template>

<script setup lang="ts">
import { EntryPage } from 'tracker-client/entry.rune';
import { tracker } from 'tracker-client/tracker.rune';
import ActionForm from '../components/ActionForm.vue';
import { useTitle } from '../title.rune';

const page = new EntryPage(tracker);
useTitle(() => 'Sign in');

const signIn = (form: FormData) =>
  page.signIn({ email: String(form.get('email')), password: String(form.get('password')) });
</script>

<template>
  <div class="panel narrow stack">
    <h1>Sign in</h1>
    <ActionForm :run="signIn" submit="Sign in" class="stack">
      <label>Email <input name="email" type="email" autocomplete="email" required /></label>
      <label>
        Password
        <input name="password" type="password" minlength="8" autocomplete="current-password" required />
      </label>
    </ActionForm>
    <p class="small muted">No account yet? <a href="/sign-up">Sign up</a></p>
  </div>
</template>

<script setup lang="ts">
import Field from '../components/Field.vue';
import { issueAt } from 'store-client/client';
import { signIn } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import { useTitle } from '../title.rune';
import { safeNext, typedIn } from './sign';

const { router } = shop;
const form = new Submission();
useTitle(() => 'Sign in | Hino Store');

function send(event: Event) {
  const text = typedIn(event);
  void form.run(() =>
    signIn({ email: text('email'), password: text('password') }, safeNext(router.url.searchParams.get('next'))),
  );
}
</script>

<template>
  <div class="acc">
    <h1>Sign in</h1>
    <p v-if="form.refusal" class="problem" role="alert">{{ form.refusal.message }}</p>
    <form class="fields" @submit.prevent="send">
      <Field
        label="Email"
        name="email"
        type="email"
        autocomplete="username"
        required
        :problem="issueAt(form.refusal, 'email')"
      />
      <Field
        label="Password"
        name="password"
        type="password"
        autocomplete="current-password"
        required
        :problem="issueAt(form.refusal, 'password')"
      />
      <button :disabled="form.pending">Sign in</button>
    </form>
    <p>No account yet? <a :href="`/sign-up${router.url.search}`">Create one</a></p>
  </div>
</template>

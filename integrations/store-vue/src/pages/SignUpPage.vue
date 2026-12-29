<script setup lang="ts">
import Field from '../components/Field.vue';
import { issueAt } from 'store-client/client';
import { signUp } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import { useTitle } from '../title.rune';
import { safeNext, typedIn } from './sign';

const { router } = shop;
const form = new Submission();
useTitle(() => 'Create an account | Hino Store');

function send(event: Event) {
  const text = typedIn(event);
  const input = { name: text('name'), email: text('email'), password: text('password') };
  void form.run(() => signUp(input, safeNext(router.url.searchParams.get('next'))));
}
</script>

<template>
  <div class="acc">
    <h1>Create an account</h1>
    <p v-if="form.refusal" class="problem" role="alert">{{ form.refusal.message }}</p>
    <form class="fields" @submit.prevent="send">
      <Field label="Name" name="name" autocomplete="name" required :problem="issueAt(form.refusal, 'input.name')" />
      <!-- An email that is taken is a refusal of the whole form, and it is about this field. -->
      <Field
        label="Email"
        name="email"
        type="email"
        autocomplete="email"
        required
        :problem="form.refusal?.reason === 'EMAIL_TAKEN' ? form.refusal.message : issueAt(form.refusal, 'input.email')"
      />
      <Field
        label="Password"
        name="password"
        type="password"
        autocomplete="new-password"
        required
        hint="8 characters at least"
        :problem="issueAt(form.refusal, 'input.password')"
      />
      <button :disabled="form.pending">Create the account</button>
    </form>
    <p>Have an account? <a :href="`/sign-in${router.url.search}`">Sign in</a></p>
  </div>
</template>

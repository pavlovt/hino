<script setup lang="ts">
import { signOut } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import SearchBox from './SearchBox.vue';

const { session } = shop;
const { layout } = session;
const leaving = new Submission();
</script>

<template>
  <header class="site">
    <a class="name" href="/">Hino Store</a>
    <SearchBox />
    <!-- Without the header's answer it is not known who is here, what is in the cart and in which currency. -->
    <div class="account">
      <template v-if="session.viewer">
        <a id="viewer" href="/account">{{ session.viewer.name }}</a>
        <a v-if="session.viewer.role === 'ADMIN'" href="/admin">Admin</a>
        <form @submit.prevent="leaving.run(signOut)">
          <button :disabled="leaving.pending">Sign out</button>
        </form>
      </template>
      <a v-else-if="!(layout.error !== undefined && !layout.current)" href="/sign-in">Sign in</a>
      <a id="cart" href="/cart">{{
        layout.error !== undefined && !layout.current ? 'Cart' : `Cart (${session.cartCount})`
      }}</a>
    </div>
    <p v-if="session.viewer && leaving.refusal" class="problem" role="alert">
      {{ leaving.refusal.message }} You may still be signed in.
    </p>
    <p v-if="layout.error !== undefined && !layout.current" class="problem" role="alert">
      Your account, the prices and the categories could not be loaded.
      <button class="plain" @click="layout.refetch()">Try again</button>
    </p>
    <nav aria-label="Categories">
      <ul>
        <li v-for="category in layout.current?.categories" :key="category.slug">
          <a :href="`/categories/${category.slug}`">{{ category.name }}</a>
        </li>
      </ul>
    </nav>
  </header>
</template>

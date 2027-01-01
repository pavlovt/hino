<script setup lang="ts">
import { $derived, $effect } from '@re-runes/vue';
import type { Resource } from '@re-runes/vue/reactivity';
import { refused } from 'store-client/client';
import Waiting from '../../components/Waiting.vue';
import { noSession } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';

const links = [
  { href: '/admin', name: 'Products' },
  { href: '/admin/orders', name: 'Orders' },
  { href: '/admin/products/new', name: 'New product' },
];

/** `on` is what the page shows. The store says with it who may see the page: a guest is sent to sign in, a customer sees 403. */
const props = defineProps<{ on: Pick<Resource<unknown>, 'current' | 'loading' | 'error' | 'refetch'> }>();
const { router } = shop;
const status = $derived(refused(props.on.error)?.status);
const isGuest = $derived(status === 401 && !props.on.loading);
$effect(() => {
  if (isGuest) noSession(router.url.pathname + router.url.search);
});
</script>

<template>
  <!-- Also when there is an older answer: who may no longer see it does not. -->
  <p v-if="status === 401" class="quiet">Loading…</p>
  <Waiting v-else-if="status === 403" :on="on" />
  <div v-else class="acc">
    <nav class="subnav" aria-label="Admin">
      <ul>
        <li v-for="{ href, name } in links" :key="href">
          <a :href="href" :aria-current="router.url.pathname === href ? 'page' : undefined">{{ name }}</a>
        </li>
      </ul>
    </nav>
    <p v-if="on.error && on.current" class="problem" role="alert">
      This page could not be loaded again, and may be old.
      <button class="plain" @click="on.refetch()">Try again</button>
    </p>
    <slot v-if="on.current" />
    <Waiting v-else :on="on" />
  </div>
</template>

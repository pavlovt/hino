<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import { Frame } from 'tracker-client/frame.rune';
import { tracker } from 'tracker-client/tracker.rune';
import Header from './components/Header.vue';
import BoardPage from './pages/BoardPage.vue';
import NoPage from './pages/NoPage.vue';
import SignInPage from './pages/SignInPage.vue';

const { router } = tracker;
new Frame(tracker);

const page = $derived.by(() => {
  if (router.url.pathname === '/sign-in') return SignInPage;
  return router.match('/projects/') === undefined ? NoPage : BoardPage;
});

const isOurs = (url: URL) => url.origin === window.location.origin && !url.pathname.startsWith('/api/');

/** Links are plain `<a>`: a click on one of the app's own changes the address and loads nothing. */
function follow(event: MouseEvent) {
  const link = (event.target as Element).closest('a');
  const other = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  if (!link || other || event.defaultPrevented || link.target || !isOurs(new URL(link.href))) return;
  event.preventDefault();
  router.go(link.href);
}
</script>

<template>
  <div style="display: contents" @click="follow">
    <Header />
    <main>
      <!-- A new page for another path, and not for another filter. -->
      <component :is="page" :key="router.url.pathname" />
    </main>
  </div>
</template>

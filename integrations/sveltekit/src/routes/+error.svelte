<script lang="ts">
  import { page } from '$app/state'
</script>

{#if page.status === 404}
  <h1>Not found</h1>
  <p>There is no such page, or it belongs to a project that you are not a member of.</p>
{:else}
  <h1>Something went wrong</h1>
  <p>Try again in a moment.</p>
{/if}
<a href="/projects">Your projects</a>

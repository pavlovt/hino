<script lang="ts">
  import 'tracker-ui/tracker.css'
  import { goto } from '$app/navigation'
  import { page } from '$app/state'
  import { authClient } from '#lib/auth-client.ts'

  let { data, children } = $props()

  async function signOut() {
    await authClient.signOut()
    await goto('/sign-in', { refreshAll: true })
  }
</script>

<svelte:head><title>Tracker</title></svelte:head>

<header class="top">
  <div>
    <a href="/" class="brand">Tracker</a>
    {#if data.user}
      <span class="muted">{data.user.name}</span>
      <button type="button" class="quiet slim" onclick={signOut}>Sign out</button>
    {:else}
      <a href="/sign-in">Sign in</a>
    {/if}
  </div>
</header>
<main>
  <!-- Only without JavaScript: ActionForm.svelte shows its message itself. -->
  {#if page.form?.error}<p class="error" role="alert">{page.form.error}</p>{/if}
  {@render children()}
</main>

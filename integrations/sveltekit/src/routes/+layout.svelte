<script lang="ts">
  import 'tracker-ui/tracker.css'
  import { goto } from '$app/navigation'
  import { page } from '$app/state'
  import { authClient } from '#lib/auth-client.ts'

  let { data, children } = $props()

  let failed = $state(false)

  async function signOut() {
    failed = false
    // better-auth's client gives what went wrong, and throws only when there was no answer.
    const { error } = await authClient.signOut().catch((error: unknown) => ({ error }))
    if (error) {
      failed = true
      return
    }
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
      {#if failed}<span class="error" role="alert">That did not work. You may still be signed in.</span>{/if}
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

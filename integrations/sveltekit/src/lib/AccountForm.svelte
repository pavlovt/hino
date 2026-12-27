<!-- Signing in and signing up. better-auth sets the cookie in its answer, so the browser itself asks. -->
<script lang="ts">
  import { goto } from '$app/navigation'
  import { authClient } from './auth-client.ts'

  let { kind }: { kind: 'sign-in' | 'sign-up' } = $props()

  let name = $state('')
  let email = $state('')
  let password = $state('')
  let error = $state('')
  let pending = $state(false)

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    pending = true
    const result =
      kind === 'sign-up'
        ? await authClient.signUp.email({ name, email, password })
        : await authClient.signIn.email({ email, password })
    pending = false
    if (result.error) error = result.error.message ?? 'That did not work'
    // The layout was rendered for somebody who is not signed in.
    else await goto('/projects', { refreshAll: true })
  }
</script>

<form class="stack" method="POST" onsubmit={submit}>
  {#if kind === 'sign-up'}
    <label>Name <input name="name" autocomplete="name" required bind:value={name} /></label>
  {/if}
  <label>Email <input name="email" type="email" autocomplete="email" required bind:value={email} /></label>
  <label>
    Password
    <input
      name="password"
      type="password"
      minlength="8"
      autocomplete={kind === 'sign-up' ? 'new-password' : 'current-password'}
      required
      bind:value={password}
    />
  </label>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <button type="submit" disabled={pending}>{kind === 'sign-up' ? 'Sign up' : 'Sign in'}</button>
</form>

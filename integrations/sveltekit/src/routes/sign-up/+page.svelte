<script lang="ts">
  import AccountForm from '#lib/AccountForm.svelte'
</script>

<svelte:head><title>Sign up · Tracker</title></svelte:head>

<div class="panel narrow stack">
  <h1>Sign up</h1>
  <AccountForm kind="sign-up" />
  <p class="small muted">You have an account? <a href="/sign-in">Sign in</a></p>
</div>

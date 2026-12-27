<script lang="ts">
  import AccountForm from '#lib/AccountForm.svelte'
</script>

<svelte:head><title>Sign in · Tracker</title></svelte:head>

<div class="panel narrow stack">
  <h1>Sign in</h1>
  <AccountForm kind="sign-in" />
  <p class="small muted">No account yet? <a href="/sign-up">Sign up</a></p>
</div>

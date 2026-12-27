<script lang="ts">
  import { enhance } from '$app/forms'
  import { page } from '$app/state'
  import Field from '#lib/account/Field.svelte'
  import { issueAt } from '#lib/account/issues.ts'
  import type { PageProps } from './$types'

  let { form }: PageProps = $props()
</script>

<template lang="braceml">
  svelte:head > title 'Sign in | Hino Store'
  h1 'Sign in'
  if form?.message {
    p.problem role=alert '{form.message}'
  }
  form.fields method=post {@attach enhance()} {
    Field(
      label="Email"
      name=email
      type=email
      autocomplete=username
      required
      value={form?.email ?? ''}
      problem={issueAt(form?.issues, 'email')}
    )
    Field(
      label="Password"
      name=password
      type=password
      autocomplete=current-password
      required
      problem={issueAt(form?.issues, 'password')}
    )
    button 'Sign in'
  }
  p {
    'No account yet? '
    a href="/sign-up{page.url.search}" 'Create one'
  }
</template>

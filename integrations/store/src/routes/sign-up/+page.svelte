<script lang="ts">
  import { enhance } from '$app/forms'
  import { page } from '$app/state'
  import Field from '#lib/account/Field.svelte'
  import { issueAt } from '#lib/account/issues.ts'
  import type { PageProps } from './$types'

  let { form }: PageProps = $props()
  // An email that is taken is a refusal of the whole form, and it is about this field.
  let emailProblem = $derived(
    form?.reason === 'EMAIL_TAKEN' ? form.message : issueAt(form?.issues, 'input.email'),
  )
</script>

<template lang="braceml">
  svelte:head > title 'Create an account | Hino Store'
  h1 'Create an account'
  if form?.message {
    p.problem role=alert '{form.message}'
  }
  form.fields method=post {@attach enhance()} {
    Field(
      label="Name"
      name=name
      autocomplete=name
      required
      value={form?.name ?? ''}
      problem={issueAt(form?.issues, 'input.name')}
    )
    Field(
      label="Email"
      name=email
      type=email
      autocomplete=email
      required
      value={form?.email ?? ''}
      problem={emailProblem}
    )
    Field(
      label="Password"
      name=password
      type=password
      autocomplete=new-password
      required
      hint="8 characters at least"
      problem={issueAt(form?.issues, 'input.password')}
    )
    button 'Create the account'
  }
  p {
    'Have an account? '
    a href="/sign-in{page.url.search}" 'Sign in'
  }
</template>

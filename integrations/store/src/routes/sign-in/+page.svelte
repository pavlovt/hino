<script lang="ts">
  import type { PageProps } from './$types'

  let { form }: PageProps = $props()
</script>

<template lang="braceml">
  h1 'Sign in'
  if form?.message {
    p.problem role=alert '{form.message}'
  }
  form.fields method=post {
    label {
      'Email'
      input type=email name=email autocomplete=username required value={form?.email ?? ''}
    }
    label {
      'Password'
      input type=password name=password autocomplete=current-password required
    }
    button 'Sign in'
  }
</template>

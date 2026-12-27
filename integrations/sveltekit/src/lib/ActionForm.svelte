<!-- A form for a form action. It shows the action's message beside itself. Without JavaScript the browser
     sends the form as it always has, and the layout shows the message. -->
<script lang="ts">
  import { enhance } from '$app/forms'
  import type { Snippet } from 'svelte'

  let {
    action,
    submit,
    class: className = 'stack',
    button = '',
    resets = false,
    children,
  }: {
    action: string
    submit: string
    class?: string
    button?: string
    /** Empty the fields after a success. For a form that adds something. */
    resets?: boolean
    children?: Snippet
  } = $props()

  let error = $state('')
  let pending = $state(false)
</script>

<form
  method="POST"
  enctype="multipart/form-data"
  {action}
  class={className}
  {@attach enhance(() => {
    pending = true
    return async ({ result, update }) => {
      pending = false
      error = result.type === 'failure' ? String(result.data?.error) : ''
      // After a success every `load` runs again, so the page shows the change.
      if (result.type !== 'failure') await update({ reset: resets })
    }
  })}
>
  {@render children?.()}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <button type="submit" class={button} disabled={pending}>{submit}</button>
</form>

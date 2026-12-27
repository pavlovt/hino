<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements'

  interface Props extends HTMLInputAttributes {
    label: string
    name: string
    hint?: string
    /** What is wrong with the value. */
    problem?: string
  }

  let { label, name, hint, problem, id = name, ...attributes }: Props = $props()
  let described = $derived([hint && `${id}-hint`, problem && `${id}-problem`].filter(Boolean).join(' '))
</script>

<template lang="braceml">
  div.field {
    label for={id} '{label}'
    input(
      {...attributes}
      id={id}
      name={name}
      aria-invalid={problem ? true : undefined}
      aria-describedby={described || undefined}
    )
    if hint {
      small id="{id}-hint" '{hint}'
    }
    if problem {
      span.problem id="{id}-problem" '{problem}'
    }
  }
</template>

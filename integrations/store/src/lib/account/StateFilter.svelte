<script lang="ts">
  import { orderStates, stateNames } from './states.ts'

  let { chosen }: { chosen: readonly string[] } = $props()
</script>

<template lang="braceml">
  form.filters method=get {
    fieldset {
      legend 'State of the order'
      each orderStates as status (status) {
        label.check {
          input type=checkbox name=status value={status} checked={chosen.includes(status)}
          ' {stateNames[status]}'
        }
      }
    }
    button 'Filter'
  }
</template>

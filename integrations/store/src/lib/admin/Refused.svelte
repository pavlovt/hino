<script lang="ts">
  import type { Refusal } from '#lib/gql.ts'

  let { message, issues = [] }: { message: string; issues?: Refusal['issues'] } = $props()

  /** `variants.0.sku` as "variant 1 sku". */
  const named = (path: string) =>
    path
      .replace(/^variants\.(\d+)/, (_, at: string) => `variant ${Number(at) + 1}`)
      .replaceAll('.', ' ')
</script>

<template lang="braceml">
  div.problem role=alert {
    p '{message}'
    if issues.length > 0 {
      ul {
        each issues as issue {
          li '{named(issue.path)}: {issue.message}'
        }
      }
    }
  }
</template>

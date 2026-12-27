<!-- Renders nothing. While it is on a page, the page follows what others do in the project. -->
<script lang="ts">
  import { refreshAll } from '$app/navigation'
  import { watchProject } from 'tracker-api/client'

  let { projectId }: { projectId: string } = $props()

  $effect(() => watchProject(projectId, () => refreshAll()))
</script>

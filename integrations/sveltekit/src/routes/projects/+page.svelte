<script lang="ts">
  import ActionForm from '#lib/ActionForm.svelte'

  let { data } = $props()
</script>

<svelte:head><title>Projects · Tracker</title></svelte:head>

<h1>Projects</h1>
{#if data.projects.length === 0}<p class="muted">You have no projects yet. Start one below.</p>{/if}
<ul class="cards plain">
  {#each data.projects as project (project.id)}
    <li class="panel">
      <h2><a href="/projects/{project.id}">{project.name}</a></h2>
      {#if project.description}<p>{project.description}</p>{/if}
      <p class="small muted">{project.open} open, {project.done} done</p>
    </li>
  {/each}
</ul>
<section class="panel narrow">
  <h2>New project</h2>
  <ActionForm action="/projects" submit="Create project">
    <label>Name <input name="name" required maxlength="100" /></label>
    <label>Description <textarea name="description" maxlength="1000"></textarea></label>
  </ActionForm>
</section>

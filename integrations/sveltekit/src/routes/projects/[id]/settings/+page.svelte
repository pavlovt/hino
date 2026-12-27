<script lang="ts">
  import ActionForm from '#lib/ActionForm.svelte'
  import Live from '#lib/Live.svelte'

  let { data } = $props()
  let owner = $derived(data.project.role === 'owner')
</script>

<svelte:head><title>Members and settings · Tracker</title></svelte:head>

<Live projectId={data.project.id} />
<a href="/projects/{data.project.id}">{data.project.name}</a>
<h1>Members and settings</h1>
<div class="columns">
  <section class="panel stack">
    <h2>Members</h2>
    <ul class="plain stack">
      {#each data.project.members as member (member.id)}
        <li class="row between">
          <span>{member.name} <span class="small muted">{member.email}</span></span>
          {#if member.role === 'owner'}
            <span class="small muted">Owner</span>
          {:else if owner}
            <ActionForm action="?/dismiss" submit="Remove" class="" button="quiet slim">
              <input type="hidden" name="userId" value={member.id} />
            </ActionForm>
          {/if}
        </li>
      {/each}
    </ul>
    {#if owner}
      <ActionForm action="?/invite" submit="Add member" resets>
        <label>Email of somebody who has signed up <input name="email" type="email" required /></label>
      </ActionForm>
    {/if}
  </section>
  {#if owner}
    <section class="panel stack">
      <h2>Project</h2>
      <ActionForm action="?/update" submit="Save">
        <label>Name <input name="name" value={data.project.name} required maxlength="100" /></label>
        <label>
          Description <textarea name="description" value={data.project.description} maxlength="1000"></textarea>
        </label>
      </ActionForm>
      <ActionForm action="?/remove" submit="Delete project" button="danger">
        <p class="small muted">Deletes its tasks, comments and files. This cannot be undone.</p>
      </ActionForm>
    </section>
  {/if}
</div>

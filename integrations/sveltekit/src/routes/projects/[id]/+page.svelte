<script lang="ts">
  import { STATUSES } from 'tracker-api/client'
  import ActionForm from '#lib/ActionForm.svelte'
  import Live from '#lib/Live.svelte'

  let { data } = $props()
</script>

<svelte:head><title>{data.project.name} · Tracker</title></svelte:head>

<Live projectId={data.project.id} />
<div class="row between">
  <h1>{data.project.name}</h1>
  <a href="/projects/{data.project.id}/settings">Members and settings</a>
</div>
{#if data.project.description}<p class="muted">{data.project.description}</p>{/if}

<!-- A form with GET is a link: SvelteKit goes there without loading the whole page. -->
<form class="row" role="search">
  <input name="search" type="search" placeholder="Search tasks" aria-label="Search tasks" value={data.search} />
  <select name="assignee" aria-label="Assigned to" value={data.assignee}>
    <option value="">Everybody</option>
    {#each data.project.members as member (member.id)}<option value={member.id}>{member.name}</option>{/each}
  </select>
  <button type="submit" class="quiet">Filter</button>
</form>

<div class="board">
  {#each STATUSES as { value, label } (value)}
    {const column = $derived(data.tasks.filter((task) => task.status === value))}
    <section data-status={value} aria-label={label}>
      <h2>{label} <span class="muted">{column.length}</span></h2>
      <ul class="plain">
        {#each column as task (task.id)}
          <li>
            <a href="/tasks/{task.id}">{task.title}</a>
            <p class="small muted">
              {[task.assignee?.name, task.dueOn && `due ${task.dueOn}`].filter(Boolean).join(', ')}
            </p>
            <div class="row">
              {#each STATUSES.filter((status) => status.value !== task.status) as status (status.value)}
                <ActionForm action="?/move" submit={status.label} class="" button="quiet slim">
                  <input type="hidden" name="id" value={task.id} />
                  <input type="hidden" name="version" value={task.version} />
                  <input type="hidden" name="status" value={status.value} />
                </ActionForm>
              {/each}
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</div>

<ActionForm action="?/add" submit="Add task" class="row" resets>
  <input name="title" placeholder="What needs to be done?" aria-label="New task" required maxlength="200" />
</ActionForm>

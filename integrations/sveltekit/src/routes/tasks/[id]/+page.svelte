<script lang="ts">
  import { STATUSES } from 'tracker-api/client'
  import ActionForm from '#lib/ActionForm.svelte'
  import Live from '#lib/Live.svelte'

  let { data } = $props()
</script>

<svelte:head><title>{data.task.title} · Tracker</title></svelte:head>

<Live projectId={data.project.id} />
<a href="/projects/{data.project.id}">{data.project.name}</a>
<h1>{data.task.title}</h1>
<div class="columns">
  <div class="stack">
    <section class="panel">
      <!-- After a change by somebody else, the form starts again from the new values. -->
      {#key data.task.version}
        <ActionForm action="?/update" submit="Save">
          <input type="hidden" name="version" value={data.task.version} />
          <label>Title <input name="title" value={data.task.title} required maxlength="200" /></label>
          <label>
            Description
            <textarea name="description" value={data.task.description} maxlength="10000"></textarea>
          </label>
          <label>
            Status
            <select name="status" value={data.task.status}>
              {#each STATUSES as { value, label } (value)}<option {value}>{label}</option>{/each}
            </select>
          </label>
          <label>
            Assigned to
            <select name="assigneeId" value={data.task.assignee?.id ?? ''}>
              <option value="">Nobody</option>
              {#each data.project.members as member (member.id)}
                <option value={member.id}>{member.name}</option>
              {/each}
            </select>
          </label>
          <label>Due <input name="dueOn" type="date" value={data.task.dueOn ?? ''} /></label>
        </ActionForm>
      {/key}
    </section>

    <section class="panel">
      <h2>Comments</h2>
      {#each data.task.comments as comment (comment.id)}
        <article class="comment">
          <div class="small muted">
            {comment.author?.name ?? 'Somebody who left'},
            <time datetime={comment.createdAt}>{comment.createdAt.slice(0, 16).replace('T', ' ')} UTC</time>
          </div>
          {comment.text}
        </article>
      {/each}
      <ActionForm action="?/comment" submit="Comment" resets>
        <textarea name="text" aria-label="Your comment" required maxlength="5000"></textarea>
      </ActionForm>
    </section>
  </div>

  <div class="stack">
    <section class="panel stack">
      <h2>Files</h2>
      <ul class="plain stack">
        {#each data.task.attachments as file (file.id)}
          <li class="row between">
            <!-- A file of the API and not a page, so the browser itself follows the link. -->
            <a href="/api/attachments/{file.id}" data-sveltekit-reload>{file.name}</a>
            <ActionForm action="?/detach" submit="Remove" class="" button="quiet slim">
              <input type="hidden" name="id" value={file.id} />
            </ActionForm>
          </li>
        {/each}
      </ul>
      <ActionForm action="?/attach" submit="Attach" resets>
        <input name="file" type="file" aria-label="File, at most 5 MB" required />
      </ActionForm>
    </section>
    <ActionForm action="?/remove" submit="Delete task" button="danger" />
  </div>
</div>

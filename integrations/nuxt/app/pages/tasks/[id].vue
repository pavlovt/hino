<script setup lang="ts">
import type { TrackerClient } from 'tracker-api/client'
import api, { calls, typed } from '~/torioki'

const { id } = useRoute('tasks-id').params
const task = await useApi(() => calls.tasks.get.request({ params: { id } }))
// A task stays in its project.
const { projectId } = task.value
const project = await useApi(() => calls.projects.get.request({ params: { id: projectId } }))

useHead({ title: () => task.value.title })
const stopLive = useLive(projectId)
const client = useClient(api)

const comment = (api: TrackerClient, form: FormData) =>
  api.tasks.comment({ params: { id }, body: { text: String(form.get('text')) } })
const attach = (api: TrackerClient, form: FormData) =>
  api.attachments.add({ params: { taskId: id }, body: { file: form.get('file') as File } })
const detach = (fileId: string) => (api: TrackerClient) => api.attachments.remove({ params: { id: fileId } })

async function remove() {
  stopLive()
  // Not the task itself, until this page has gone: it would ask for what is not there.
  await typed(client, ['/api/projects']).tasks.remove({ params: { id } })
  await navigateTo(`/projects/${projectId}`)
  await client.invalidate('/api/tasks')
}
</script>

<template>
  <div>
    <NuxtLink :to="`/projects/${project.id}`">{{ project.name }}</NuxtLink>
    <h1>{{ task.title }}</h1>
    <div class="columns">
      <div class="stack">
        <section class="panel">
          <TaskForm :key="task.version" :task="task" :members="project.members" />
        </section>

        <section class="panel">
          <h2>Comments</h2>
          <article v-for="entry in task.comments" :key="entry.id" class="comment">
            <div class="small muted">
              {{ entry.author?.name ?? 'Somebody who left' }},
              <time :datetime="entry.createdAt">{{ entry.createdAt.slice(0, 16).replace('T', ' ') }} UTC</time>
            </div>
            {{ entry.text }}
          </article>
          <ActionForm :run="comment" submit="Comment" class="stack" resets>
            <textarea name="text" aria-label="Your comment" required maxlength="5000" />
          </ActionForm>
        </section>
      </div>

      <div class="stack">
        <section class="panel stack">
          <h2>Files</h2>
          <ul class="plain stack">
            <li v-for="file in task.attachments" :key="file.id" class="row between">
              <!-- Not a <NuxtLink>: it is a file of the API and not a page. -->
              <a :href="`/api/attachments/${file.id}`">{{ file.name }}</a>
              <ActionForm :run="detach(file.id)" submit="Remove" button="quiet slim" />
            </li>
          </ul>
          <ActionForm :run="attach" submit="Attach" class="stack" resets>
            <input name="file" type="file" aria-label="File, at most 5 MB" required >
          </ActionForm>
        </section>
        <ActionForm :run="remove" submit="Delete task" button="danger" />
      </div>
    </div>
  </div>
</template>

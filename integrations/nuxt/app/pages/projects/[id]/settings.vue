<script setup lang="ts">
import type { TrackerClient } from 'tracker-api/client'
import api, { calls, typed } from '~/torioki'

useHead({ title: 'Members and settings' })

const { id } = useRoute('projects-id-settings').params
const project = await useApi(() => calls.projects.get.request({ params: { id } }))
const owner = computed(() => project.value.role === 'owner')
const stopLive = useLive(id)
const client = useClient(api)

const invite = (api: TrackerClient, form: FormData) =>
  api.projects.invite({ params: { id }, body: { email: String(form.get('email')) } })
const dismiss = (userId: string) => (api: TrackerClient) => api.projects.dismiss({ params: { id, userId } })

async function remove() {
  stopLive()
  // Only the list is dropped, until this page has gone: it would ask for a project that is not there.
  await typed(client, [{ exact: '/api/projects' }]).projects.remove({ params: { id } })
  await navigateTo('/projects')
  await forgetProject(id)
}
</script>

<template>
  <div>
    <NuxtLink :to="`/projects/${id}`">{{ project.name }}</NuxtLink>
    <h1>Members and settings</h1>
    <div class="columns">
      <section class="panel stack">
        <h2>Members</h2>
        <ul class="plain stack">
          <li v-for="member in project.members" :key="member.id" class="row between">
            <span>
              {{ member.name }} <span class="small muted">{{ member.email }}</span>
            </span>
            <span v-if="member.role === 'owner'" class="small muted">Owner</span>
            <ActionForm v-else-if="owner" :run="dismiss(member.id)" submit="Remove" button="quiet slim" />
          </li>
        </ul>
        <ActionForm v-if="owner" :run="invite" submit="Add member" class="stack" resets>
          <label>Email of somebody who has signed up <input name="email" type="email" required ></label>
        </ActionForm>
      </section>
      <section v-if="owner" class="panel stack">
        <h2>Project</h2>
        <ProjectForm :key="`${project.name}\n${project.description}`" :project="project" />
        <ActionForm :run="remove" submit="Delete project" button="danger" class="stack">
          <p class="small muted">Deletes its tasks, comments and files. This cannot be undone.</p>
        </ActionForm>
      </section>
    </div>
  </div>
</template>

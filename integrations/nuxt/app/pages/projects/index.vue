<script setup lang="ts">
import api, { calls, typed } from '~/torioki'

useHead({ title: 'Projects' })

// Not kept for long: this page follows no project, so nobody tells it of a change.
const projects = await useApi(() => calls.projects.list.request(), { staleTime: 5_000 })

const client = useClient(api)
async function create(_api: unknown, form: FormData) {
  const body = { name: String(form.get('name')), description: String(form.get('description')) }
  // The list is dropped when this page has gone: it would show the new project just before that.
  const { id } = await typed(client, []).projects.create({ body })
  await navigateTo(`/projects/${id}`)
  await client.invalidate({ exact: '/api/projects' })
}
</script>

<template>
  <div>
    <h1>Projects</h1>
    <p v-if="projects.length === 0" class="muted">You have no projects yet. Start one below.</p>
    <ul class="cards plain">
      <li v-for="project in projects" :key="project.id" class="panel">
        <h2><NuxtLink :to="`/projects/${project.id}`">{{ project.name }}</NuxtLink></h2>
        <p v-if="project.description">{{ project.description }}</p>
        <p class="small muted">{{ project.open }} open, {{ project.done }} done</p>
      </li>
    </ul>
    <section class="panel narrow">
      <h2>New project</h2>
      <ActionForm :run="create" submit="Create project" class="stack">
        <label>Name <input name="name" required maxlength="100" ></label>
        <label>Description <textarea name="description" maxlength="1000" /></label>
      </ActionForm>
    </section>
  </div>
</template>

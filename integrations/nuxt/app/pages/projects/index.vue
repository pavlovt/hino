<script setup lang="ts">
import type { TrackerClient } from 'tracker-api/client'

useHead({ title: 'Projects' })

const projects = await useApi('projects', (api) => api.projects.list())

async function create(api: TrackerClient, form: FormData) {
  const body = { name: String(form.get('name')), description: String(form.get('description')) }
  const { id } = await api.projects.create({ body })
  await navigateTo(`/projects/${id}`)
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

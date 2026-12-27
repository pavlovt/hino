<script setup lang="ts">
import { STATUSES, type Status, type Task, type TrackerClient } from 'tracker-api/client'

const route = useRoute('projects-id')
const { id } = route.params
const text = (value: unknown) => (typeof value === 'string' ? value : '')

const project = await useApi(`project:${id}`, (api) => api.projects.get({ params: { id } }))
// The filter is in the URL. The function reads it at each call, so loading again is all a new filter needs.
const tasks = await useApi(`tasks:${id}`, (api) =>
  api.projectTasks.list({
    params: { projectId: id },
    query: { search: text(route.query.search) || undefined, assignee: text(route.query.assignee) || undefined },
  }),
)
watch(
  () => route.query,
  () => refreshNuxtData(`tasks:${id}`),
)

useHead({ title: () => project.value.name })
useLive(id)

const dueOf = (task: Task) => [task.assignee?.name, task.dueOn && `due ${task.dueOn}`].filter(Boolean).join(', ')

function filter(event: Event) {
  const form = new FormData(event.currentTarget as HTMLFormElement)
  const query = Object.fromEntries([...form].filter(([, value]) => value !== '')) as Record<string, string>
  return navigateTo({ query })
}
const add = (api: TrackerClient, form: FormData) =>
  api.projectTasks.create({ params: { projectId: id }, body: { title: String(form.get('title')) } })
const move = (task: Task, status: Status) => (api: TrackerClient) =>
  api.tasks.update({ params: { id: task.id }, body: { version: task.version, status } })
</script>

<template>
  <div>
    <div class="row between">
      <h1>{{ project.name }}</h1>
      <NuxtLink :to="`/projects/${id}/settings`">Members and settings</NuxtLink>
    </div>
    <p v-if="project.description" class="muted">{{ project.description }}</p>

    <!-- The key: another filter in the URL, for example by the back button, starts a new form. -->
    <form :key="route.fullPath" class="row" role="search" @submit.prevent="filter">
      <input
        name="search"
        type="search"
        placeholder="Search tasks"
        aria-label="Search tasks"
        :value="text(route.query.search)"
      >
      <select name="assignee" aria-label="Assigned to">
        <option value="">Everybody</option>
        <option
          v-for="member in project.members"
          :key="member.id"
          :value="member.id"
          :selected="member.id === route.query.assignee"
        >
          {{ member.name }}
        </option>
      </select>
      <button type="submit" class="quiet">Filter</button>
    </form>

    <div class="board">
      <section v-for="{ value, label } in STATUSES" :key="value" :data-status="value" :aria-label="label">
        <h2>
          {{ label }} <span class="muted">{{ tasks.filter((task) => task.status === value).length }}</span>
        </h2>
        <ul class="plain">
          <li v-for="task in tasks.filter((task) => task.status === value)" :key="task.id">
            <NuxtLink :to="`/tasks/${task.id}`">{{ task.title }}</NuxtLink>
            <p class="small muted">{{ dueOf(task) }}</p>
            <div class="row">
              <ActionForm
                v-for="status in STATUSES.filter((status) => status.value !== task.status)"
                :key="status.value"
                :run="move(task, status.value)"
                :submit="status.label"
                button="quiet slim"
              />
            </div>
          </li>
        </ul>
      </section>
    </div>

    <ActionForm :run="add" submit="Add task" class="row" resets>
      <input name="title" placeholder="What needs to be done?" aria-label="New task" required maxlength="200" >
    </ActionForm>
  </div>
</template>

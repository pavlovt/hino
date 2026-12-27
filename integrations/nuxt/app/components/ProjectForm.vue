<script setup lang="ts">
// A copy of the project's fields, for the same reason as in TaskForm.vue.
import type { Project, TrackerClient } from 'tracker-api/client'

const props = defineProps<{ project: Project }>()

const fields = reactive({ name: props.project.name, description: props.project.description })

const { id } = props.project
const save = (api: TrackerClient) => api.projects.update({ params: { id }, body: { ...fields } })
</script>

<template>
  <ActionForm :run="save" submit="Save" class="stack">
    <label>Name <input v-model="fields.name" required maxlength="100" ></label>
    <label>Description <textarea v-model="fields.description" maxlength="1000" /></label>
  </ActionForm>
</template>

<script setup lang="ts">
// The fields are a copy of the task, made when the form appears. The page loads the task again whenever
// somebody changes the project, and fields bound to it directly would lose what is typed and not saved.
// The page gives the form the task's version as its key, so another version starts a new form.
import { type Project, STATUSES, type TaskDetail, type TrackerClient } from 'tracker-api/client'

const props = defineProps<{ task: TaskDetail; members: Project['members'] }>()

const fields = reactive({
  title: props.task.title,
  description: props.task.description,
  status: props.task.status,
  assigneeId: props.task.assignee?.id ?? '',
  dueOn: props.task.dueOn ?? '',
})

const { id, version } = props.task
const save = (api: TrackerClient) =>
  api.tasks.update({
    params: { id },
    body: { ...fields, version, assigneeId: fields.assigneeId || null, dueOn: fields.dueOn || null },
  })
</script>

<template>
  <ActionForm :run="save" submit="Save" class="stack">
    <label>Title <input v-model="fields.title" required maxlength="200" ></label>
    <label>Description <textarea v-model="fields.description" maxlength="10000" /></label>
    <label>
      Status
      <select v-model="fields.status">
        <option v-for="{ value, label } in STATUSES" :key="value" :value="value">{{ label }}</option>
      </select>
    </label>
    <label>
      Assigned to
      <select v-model="fields.assigneeId">
        <option value="">Nobody</option>
        <option v-for="member in members" :key="member.id" :value="member.id">{{ member.name }}</option>
      </select>
    </label>
    <label>Due <input v-model="fields.dueOn" type="date" ></label>
  </ActionForm>
</template>

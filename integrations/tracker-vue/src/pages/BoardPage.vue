<script setup lang="ts">
import type { Task } from 'tracker-api/client';
import { BoardPage } from 'tracker-client/board.rune';
import { tracker } from 'tracker-client/tracker.rune';
import ActionForm from '../components/ActionForm.vue';
import { useTitle } from '../title.rune';

const page = new BoardPage(tracker);
useTitle(() => page.project.current?.name);

const dueOf = (task: Task) => [task.assignee?.name, task.dueOn && `due ${task.dueOn}`].filter(Boolean).join(', ');

function filter(event: Event) {
  const form = new FormData(event.currentTarget as HTMLFormElement);
  page.filter({ search: String(form.get('search')), assignee: String(form.get('assignee')) });
}
const add = (form: FormData) => page.add({ title: String(form.get('title')) });
</script>

<template>
  <template v-if="page.failure">
    <h1>{{ page.failure === 404 ? 'Not found' : 'Something went wrong' }}</h1>
    <p v-if="page.failure === 404">There is no such page, or it belongs to a project that you are not a member of.</p>
    <p v-else>Try again in a moment.</p>
  </template>
  <div v-else-if="page.project.current && page.tasks.current">
    <div class="row between">
      <h1>{{ page.project.current.name }}</h1>
      <a :href="`/projects/${page.id}/settings`">Members and settings</a>
    </div>
    <p v-if="page.project.current.description" class="muted">{{ page.project.current.description }}</p>

    <!-- The key: another filter in the address, for example by Back, starts a new form. -->
    <form :key="tracker.router.url.search" class="row" role="search" @submit.prevent="filter">
      <input name="search" type="search" placeholder="Search tasks" aria-label="Search tasks" :value.attr="page.search" />
      <select name="assignee" aria-label="Assigned to">
        <option value="">Everybody</option>
        <option
          v-for="member in page.project.current.members"
          :key="member.id"
          :value="member.id"
          :selected="member.id === page.assignee"
        >
          {{ member.name }}
        </option>
      </select>
      <button type="submit" class="quiet">Filter</button>
    </form>

    <div class="board">
      <section v-for="{ value, label, tasks, moves } in page.columns" :key="value" :data-status="value" :aria-label="label">
        <h2>
          {{ label }} <span class="muted">{{ tasks.length }}</span>
        </h2>
        <ul class="plain">
          <li v-for="task in tasks" :key="task.id">
            <a :href="`/tasks/${task.id}`">{{ task.title }}</a>
            <p class="small muted">{{ dueOf(task) }}</p>
            <div class="row">
              <ActionForm
                v-for="to in moves"
                :key="to.value"
                :run="() => page.move(task, to.value)"
                :submit="to.label"
                button="quiet slim"
              />
            </div>
          </li>
        </ul>
      </section>
    </div>

    <ActionForm :run="add" submit="Add task" class="row" resets>
      <input name="title" placeholder="What needs to be done?" aria-label="New task" required maxlength="200" />
    </ActionForm>
  </div>
</template>

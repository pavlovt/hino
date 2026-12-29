<script setup lang="ts">
import type { Choices } from 'store-documents/admin';
import { issueAt, type Refusal } from 'store-client/client';
import Field from '../../components/Field.vue';
import type { Fields } from './product-form';

const props = defineProps<{ fields: Fields; choices: Choices; refusal: Refusal | undefined }>();
const problem = (name: string) => issueAt(props.refusal, name);
const selected = (id: string) => (id === props.fields.categoryId || undefined);
</script>

<template>
  <Field label="Name" name="name" required :initial="fields.name" :problem="problem('name')" />
  <Field
    label="Slug"
    name="slug"
    required
    hint="The name in the address: small letters, digits and single hyphens."
    :initial="fields.slug"
    :problem="problem('slug')"
  />
  <div class="field">
    <label for="description">Description</label>
    <textarea id="description" name="description" rows="5">{{ fields.description }}</textarea>
    <span v-if="problem('description')" class="problem">{{ problem('description') }}</span>
  </div>
  <Field
    label="Badge"
    name="badge"
    hint="A word on its card, such as New. Empty for none."
    :initial="fields.badge"
    :problem="problem('badge')"
  />
  <div class="field">
    <label for="categoryId">Category</label>
    <select id="categoryId" name="categoryId">
      <template v-for="category in choices" :key="category.id">
        <option :value="category.id" :selected.attr="selected(category.id)">{{ category.name }}</option>
        <option v-for="child in category.children" :key="child.id" :value="child.id" :selected.attr="selected(child.id)">
          {{ category.name }} / {{ child.name }}
        </option>
      </template>
    </select>
    <span v-if="problem('categoryId')" class="problem">{{ problem('categoryId') }}</span>
  </div>
  <label class="check">
    <input type="checkbox" name="published" :checked.attr="fields.published || undefined" /> Published in the store
  </label>
</template>

<!-- A labelled field. What is not a prop goes to the input. -->
<script setup lang="ts">
defineOptions({ inheritAttrs: false });
const props = defineProps<{
  label: string;
  name: string;
  /** What the field starts with: typing over it stays, as after a refusal. */
  initial?: string | number;
  hint?: string;
  /** What is wrong with the value. */
  problem?: string;
}>();
const described = () =>
  [props.hint && `${props.name}-hint`, props.problem && `${props.name}-problem`].filter(Boolean).join(' ') || undefined;
</script>

<template>
  <div class="field">
    <label :for="name">{{ label }}</label>
    <input
      v-bind="$attrs"
      :id="name"
      :name="name"
      :value.attr="initial"
      :aria-invalid="problem ? true : undefined"
      :aria-describedby="described()"
    />
    <small v-if="hint" :id="`${name}-hint`">{{ hint }}</small>
    <span v-if="problem" :id="`${name}-problem`" class="problem">{{ problem }}</span>
  </div>
</template>

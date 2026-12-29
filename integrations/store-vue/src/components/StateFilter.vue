<!-- The form above a list of orders, of the account and of the admin. -->
<script setup lang="ts">
import { stateNames } from '../format';
import { shop } from 'store-client/shop.rune';
import { orderStates } from 'store-client/orders.rune';

defineProps<{ chosen: readonly string[] }>();
const { router } = shop;
</script>

<template>
  <form class="filters" method="get">
    <!-- New boxes for a new address, so that they show what it says. -->
    <fieldset :key="router.url.search">
      <legend>State of the order</legend>
      <label v-for="status in orderStates" :key="status" class="check">
        <input type="checkbox" name="status" :value="status" :checked.attr="chosen.includes(status) || undefined" />{{ ' ' }}{{ stateNames[status] }}
      </label>
    </fieldset>
    <button>Filter</button>
  </form>
</template>

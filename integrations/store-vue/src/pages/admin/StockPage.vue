<!-- `/admin`: the products with the least stock first. -->
<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import Field from '../../components/Field.vue';
import { shop } from '../../store/instance.rune';
import { useTitle } from '../../title.rune';
import AdminPage from './AdminPage.vue';
import StockList from './StockList.vue';

const { admin, router } = shop;
const filter = $derived(admin.filter());
useTitle(() => (admin.products.current ? 'Products | Admin | Hino Store' : undefined));
const selected = (value: string) => (filter.published === value || undefined);
</script>

<template>
  <AdminPage :on="admin.products">
    <h1>Products</h1>
    <form class="filters" method="get">
      <!-- New fields for a new address, so that they show what it says. -->
      <template v-for="search in [router.url.search]" :key="search">
        <Field label="Name or SKU" name="text" type="search" :initial="filter.text" />
        <Field label="Stock at most" name="maxStock" type="number" min="0" :initial="filter.maxStock ?? ''" />
        <div class="field">
          <label for="published">In the store</label>
          <select id="published" name="published">
            <option value="">All</option>
            <option value="yes" :selected.attr="selected('yes')">Published</option>
            <option value="no" :selected.attr="selected('no')">Not published</option>
          </select>
        </div>
      </template>
      <button>Filter</button>
    </form>
    <!-- A new one for a new address: neither a message nor a change that was typed goes with it. -->
    <StockList :key="router.url.search" />
  </AdminPage>
</template>

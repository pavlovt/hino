<script lang="ts">
  import Field from '#lib/account/Field.svelte'
  import { formatMoney } from '#lib/shop/format.ts'
  import { issueAt } from '#lib/account/issues.ts'
  import type { Refusal } from '#lib/gql.ts'
  import type { Categories, Product, Values } from './product-form.ts'

  interface Props {
    values: Values
    categories: Categories
    currency: string
    issues?: Refusal['issues']
    /** The variants that there are, for the supplier's price. Left out for a new product. */
    variants?: Product['variants']
  }

  let { values, categories, currency, issues, variants = [] }: Props = $props()
  let choices = $derived(
    categories.flatMap((category) => [
      { id: category.id, name: category.name },
      ...category.children.map((child) => ({ id: child.id, name: `${category.name} / ${child.name}` })),
    ]),
  )
  const supplierPriceOf = (id: string) => variants.find((variant) => variant.id === id)?.supplierPrice
</script>

<template lang="braceml">
  Field label="Name" name=name required value={values.name} problem={issueAt(issues, 'name')}
  Field(
    label="Slug"
    name=slug
    required
    hint="The name in the address: small letters, digits and single hyphens."
    value={values.slug}
    problem={issueAt(issues, 'slug')}
  )
  div.field {
    label for=description 'Description'
    textarea id=description name=description rows={5} value={values.description}
    if issueAt(issues, 'description') {
      span.problem '{issueAt(issues, "description")}'
    }
  }
  Field(
    label="Badge"
    name=badge
    hint="A word on its card, such as New. Empty for none."
    value={values.badge}
    problem={issueAt(issues, 'badge')}
  )
  div.field {
    label for=categoryId 'Category'
    select id=categoryId name=categoryId {
      each choices as choice (choice.id) {
        option value={choice.id} selected={choice.id === values.categoryId} '{choice.name}'
      }
    }
    if issueAt(issues, 'categoryId') {
      span.problem '{issueAt(issues, "categoryId")}'
    }
  }
  label.check {
    input type=checkbox name=published checked={values.published}
    ' Published in the store'
  }
  h2 'Variants'
  each values.variants as row, i (row.id || i) {
    fieldset.variant {
      if row.id {
        legend 'Variant {row.sku}'
      } else {
        legend 'New variant'
      }
      input type=hidden name="v.{i}.id" value={row.id}
      input type=hidden name="v.{i}.was" value={row.was}
      Field(
        label="SKU"
        name="v.{i}.sku"
        value={row.sku}
        problem={issueAt(issues, `variants.${i}.sku`)}
      )
      Field(
        label="Price in {currency}"
        name="v.{i}.price"
        inputmode=decimal
        value={row.price}
        problem={issueAt(issues, `variants.${i}.price`)}
      )
      each row.options as option, k {
        Field label="Option {k + 1}" name="v.{i}.option.{k}.name" value={option.name}
        Field label="Value {k + 1}" name="v.{i}.option.{k}.value" value={option.value}
      }
      if row.id && supplierPriceOf(row.id) != null {
        p.quiet 'Supplier price: {formatMoney(supplierPriceOf(row.id) ?? 0, currency)}'
      }
    }
  }
</template>

import { Component, input } from '@angular/core';
import { $derived } from '@re-runes/angular';
import type { Choices, EditedProduct } from 'store-documents/admin';
import { issueAt, type Refusal } from 'store-client/client';
import { Field } from '../../components/field';
import { shop } from 'store-client/shop.rune';
import type { Fields, Row } from './product-form';

@Component({
  selector: 'app-text-fields',
  imports: [Field],
  host: { style: 'display: contents' },
  template: `
    <app-field label="Name" name="name" [required]="true" [value]="fields().name" [problem]="problem('name')" />
    <app-field
      label="Slug"
      name="slug"
      [required]="true"
      hint="The name in the address: small letters, digits and single hyphens."
      [value]="fields().slug"
      [problem]="problem('slug')"
    />
    <div class="field">
      <label for="description">Description</label>
      <textarea id="description" name="description" rows="5" [defaultValue]="fields().description"></textarea>
      @if (problem('description')) {
        <span class="problem">{{ problem('description') }}</span>
      }
    </div>
    <app-field
      label="Badge"
      name="badge"
      hint="A word on its card, such as New. Empty for none."
      [value]="fields().badge"
      [problem]="problem('badge')"
    />
    <div class="field">
      <label for="categoryId">Category</label>
      <select id="categoryId" name="categoryId">
        @for (category of choices(); track category.id) {
          <option [value]="category.id" [defaultSelected]="category.id === fields().categoryId">{{ category.name }}</option>
          @for (child of category.children; track child.id) {
            <option [value]="child.id" [defaultSelected]="child.id === fields().categoryId">
              {{ category.name }} / {{ child.name }}
            </option>
          }
        }
      </select>
      @if (problem('categoryId')) {
        <span class="problem">{{ problem('categoryId') }}</span>
      }
    </div>
    <label class="check">
      <input type="checkbox" name="published" [defaultChecked]="fields().published" /> Published in the store
    </label>
  `,
})
export class TextFields {
  fields = input.required<Fields>();
  choices = input.required<Choices>();
  refusal = input.required<Refusal | undefined>();

  problem(path: string) {
    return issueAt(this.refusal(), path);
  }
}

@Component({
  selector: 'app-variant-fields',
  imports: [Field],
  host: { style: 'display: contents' },
  template: `
    @for (row of rows(); track row.id || $index; let i = $index) {
      <fieldset class="variant">
        <legend>{{ row.id ? 'Variant ' + row.sku : 'New variant' }}</legend>
        <input type="hidden" [name]="'v.' + i + '.id'" [value]="row.id" />
        <app-field label="SKU" [name]="'v.' + i + '.sku'" [value]="row.sku" [problem]="problem(i, 'sku')" />
        <app-field
          [label]="'Price in ' + currency"
          [name]="'v.' + i + '.price'"
          inputmode="decimal"
          [value]="row.price"
          [problem]="problem(i, 'price')"
        />
        @for (option of row.options; track $index; let k = $index) {
          <app-field [label]="'Option ' + (k + 1)" [name]="'v.' + i + '.option.' + k + '.name'" [value]="option.name" />
          <app-field [label]="'Value ' + (k + 1)" [name]="'v.' + i + '.option.' + k + '.value'" [value]="option.value" />
        }
        @if (supplierPriceOf(row.id) !== undefined) {
          <p class="quiet">Supplier price: {{ session.money(supplierPriceOf(row.id)!) }}</p>
        }
      </fieldset>
    }
  `,
})
export class VariantFields {
  rows = input.required<Row[]>();
  refusal = input.required<Refusal | undefined>();
  variants = input<EditedProduct['variants']>([]);
  session = shop.session;

  get currency() {
    return this.session.layout.current?.currency ?? '';
  }

  problem(row: number, field: string) {
    return issueAt(this.refusal(), `variants.${row}.${field}`);
  }

  supplierPriceOf(id: string) {
    return this.variants().find((variant) => variant.id === id)?.supplierPrice ?? undefined;
  }
}

/**
 * The two parts of the form have a key each: what they show. So a part is made anew when the store has other values for
 * it, and what was typed stays when it has not, as after a refusal or a change of the stock.
 */
@Component({
  selector: 'app-product-fields',
  imports: [TextFields, VariantFields],
  host: { style: 'display: contents' },
  template: `
    @for (key of [fieldsKey]; track key) {
      <app-text-fields [fields]="fields()" [choices]="choices()" [refusal]="refusal()" />
    }
    <h2>Variants</h2>
    @for (key of [rowsKey]; track key) {
      <app-variant-fields [rows]="rows()" [refusal]="refusal()" [variants]="variants()" />
    }
  `,
})
export class ProductFields {
  fields = input.required<Fields>();
  rows = input.required<Row[]>();
  choices = input.required<Choices>();
  refusal = input.required<Refusal | undefined>();
  /** The variants that there are, for the supplier's price. Left out for a new product. */
  variants = input<EditedProduct['variants']>([]);
  fieldsKey = $derived.by(() => JSON.stringify(this.fields()));
  rowsKey = $derived.by(() => JSON.stringify(this.rows()));
}

import { Component, input } from '@angular/core';
import { $derived, $effect, $state } from '@re-runes/angular';
import type { EditedProduct } from 'store-documents/admin';
import type { Refusal } from 'store-client/client';
import { Field } from '../../components/field';
import { Title } from '../../components/title';
import { NotFound, Waiting } from '../../components/waiting';
import { addPhoto, changeStock, createProduct, removePhoto, saveProduct } from 'store-client/admin-actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import { AdminPage, AdminRefused } from './admin-page';
import { ChangeBy } from './change-by';
import { changedVariants, emptyRow, fieldsOf, readForm, rowsOf } from './product-form';
import { ProductFields } from './product-fields';
import { readStock } from './stock-form';

/** `/admin/products/new` */
@Component({
  selector: 'app-new-product-page',
  imports: [AdminPage, AdminRefused, ProductFields, Title],
  host: { style: 'display: contents' },
  template: `
    <app-admin-page [on]="choices">
      <ng-template>
        <app-title text="New product | Admin | Hino Store" />
        <h1>New product</h1>
        <app-admin-refused [refusal]="form.refusal" />
        <form class="wide" (submit)="send($event)">
          <app-product-fields [fields]="empty" [rows]="rows" [choices]="categories" [refusal]="form.refusal" />
          <button [disabled]="form.pending">Create the product</button>
        </form>
      </ng-template>
    </app-admin-page>
  `,
})
export class NewProductPage {
  choices = shop.admin.choices;
  form = new Submission();
  categories = $derived.by(() => this.choices.current?.categories ?? []);
  empty = $derived.by(() => ({
    name: '',
    slug: '',
    description: '',
    badge: '',
    categoryId: this.categories[0]?.id ?? '',
    published: false,
  }));
  rows = [emptyRow(), emptyRow(), emptyRow()];

  send(event: Event) {
    event.preventDefault();
    const { fields, rows } = readForm(new FormData(event.currentTarget as HTMLFormElement));
    const { refusal, variants, atRows } = changedVariants(rows);
    void this.form.run(
      async () => refusal ?? atRows(await createProduct({ ...fields, badge: fields.badge || null, variants })),
    );
  }
}

@Component({
  selector: 'app-product-editor',
  imports: [AdminRefused, ChangeBy, Field, ProductFields, Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    <app-title [text]="product().name + ' | Admin | Hino Store'" />
    <h1>{{ product().name }}</h1>
    @if (product().published) {
      <p><a [href]="'/products/' + product().slug">See it in the store</a></p>
    } @else {
      <p class="quiet">Not published: only an admin sees it.</p>
    }
    @if (form.done || isNew) {
      <p class="done" role="status">{{ form.done ? said.message : 'The product was created.' }}</p>
    }
    <app-admin-refused [refusal]="form.refusal" />

    <h2>Stock</h2>
    <form (submit)="sendStock($event)">
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">SKU</th>
              <th scope="col">In stock</th>
              <th scope="col">Change by</th>
            </tr>
          </thead>
          <tbody>
            @for (variant of product().variants; track variant.id) {
              <tr>
                <th scope="row">{{ variant.sku }}</th>
                <td><output>{{ stockOf(variant) }}</output></td>
                <td><app-change-by [variant]="variant" /></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <button [disabled]="form.pending">Change the stock</button>
    </form>

    <h2>Fields</h2>
    @if (choices.current) {
      <form class="wide" (submit)="save($event)">
        <app-product-fields
          [fields]="fields"
          [rows]="rows"
          [choices]="choices.current.categories"
          [refusal]="form.refusal"
          [variants]="product().variants"
        />
        <button [disabled]="form.pending">Save the product</button>
      </form>
    } @else {
      <app-waiting [on]="choices" />
    }

    <h2>Photos</h2>
    @if (product().photos.length > 0) {
      <ul class="photos">
        @for (photo of product().photos; track photo.id) {
          <li>
            <img [src]="photo.url" [alt]="photo.alt" />
            <button [attr.aria-label]="'Remove the photo: ' + photo.alt" [disabled]="form.pending" (click)="remove(photo.id)">
              Remove
            </button>
          </li>
        }
      </ul>
    } @else {
      <p>No photo yet.</p>
    }
    <form class="wide" (submit)="upload($event)">
      <app-field label="What the photo shows" name="alt" [required]="true" [maxlength]="200" />
      <app-field
        label="Photo"
        name="photo"
        type="file"
        [required]="true"
        accept="image/png,image/jpeg"
        hint="A PNG or a JPEG of 5 MB at most. Eight photos at most."
      />
      <button [disabled]="form.pending">Upload</button>
    </form>
  `,
})
export class ProductEditor {
  product = input.required<EditedProduct>();
  choices = shop.admin.choices;
  // One for the four forms: a message is about what was sent last.
  form = new Submission();
  said = $state({ message: '' });
  fields = $derived.by(() => fieldsOf(this.product()));
  rows = $derived.by(() => rowsOf(this.product()));
  /**
   * The product whose stock is followed: the store tells that of a published one only. Only the id, so that the effect
   * below subscribes again for another product, or when it is published, and not for every answer.
   */
  followed = $derived.by(() => (this.product().published ? this.product().id : undefined));

  constructor() {
    $effect(() => (this.followed === undefined ? undefined : shop.admin.stock.watch(this.followed)));
  }

  get isNew() {
    return shop.router.url.searchParams.get('done') === 'created' && !this.said.message && !this.form.refusal;
  }

  stockOf(variant: { id: string; stock: number }) {
    const { newest } = shop.admin.stock;
    const live = newest && newest.productId === this.followed ? newest.variants : [];
    return live.find((one) => one.id === variant.id)?.stock ?? variant.stock;
  }

  /** Sends one of the forms, and empties it afterwards if it is one that adds something. */
  async run(message: string, send: () => Promise<Refusal | undefined>, element?: HTMLFormElement) {
    this.said.message = message;
    if (await this.form.run(send)) element?.reset();
  }

  sendStock(event: Event) {
    event.preventDefault();
    const element = event.currentTarget as HTMLFormElement;
    const changes = readStock(new FormData(element));
    if (typeof changes === 'string') return this.form.refuse(changes);
    void this.run('The stock was changed.', () => changeStock(changes), element);
  }

  save(event: Event) {
    event.preventDefault();
    const { fields, rows } = readForm(new FormData(event.currentTarget as HTMLFormElement));
    const { refusal, variants, atRows } = changedVariants(rows, this.rows);
    const id = this.product().id;
    void this.run('The product was saved.', async () => {
      if (refusal) return refusal;
      // Null empties the badge.
      const changes = { ...fields, badge: fields.badge || null };
      return atRows(await saveProduct({ id, changes, ...(variants.length > 0 && { variants }) }));
    });
  }

  upload(event: Event) {
    event.preventDefault();
    const element = event.currentTarget as HTMLFormElement;
    const sent = new FormData(element);
    const photo = sent.get('photo');
    if (!(photo instanceof File) || photo.size === 0) return this.form.refuse('Choose a PNG or a JPEG picture');
    const id = this.product().id;
    void this.run('The photo was added.', () => addPhoto(id, String(sent.get('alt') ?? ''), photo), element);
  }

  remove(photoId: string) {
    void this.run('The photo was removed.', () => removePhoto(photoId));
  }
}

/** `/admin/products/:id` */
@Component({
  selector: 'app-admin-product-page',
  imports: [AdminPage, NotFound, ProductEditor],
  host: { style: 'display: contents' },
  template: `
    <app-admin-page [on]="answer">
      <ng-template>
        @if (product?.id === id()) {
          <app-product-editor [product]="product!" />
        } @else {
          <app-not-found message="No such product" />
        }
      </ng-template>
    </app-admin-page>
  `,
})
export class AdminProductPage {
  id = input.required<string>();
  answer = shop.admin.product;

  get product() {
    return this.answer.current?.admin?.product;
  }
}

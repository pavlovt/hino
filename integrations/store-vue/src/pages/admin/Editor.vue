<script setup lang="ts">
import { $derived, $effect, $state } from '@re-runes/vue';
import type { EditedProduct } from 'store-documents/admin';
import type { Refusal } from 'store-client/client';
import Field from '../../components/Field.vue';
import Waiting from '../../components/Waiting.vue';
import { addPhoto, changeStock, removePhoto, saveProduct } from 'store-client/admin-actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import ChangeBy from './ChangeBy.vue';
import { changedVariants, fieldsOf, readForm, rowsOf } from './product-form';
import ProductFields from './ProductFields.vue';
import Refused from './Refused.vue';
import { readStock } from './stock-form';

const props = defineProps<{ product: EditedProduct }>();
const { admin, router } = shop;
const { choices, stock } = admin;
// One for the four forms: a message is about what was sent last.
const form = new Submission();
const said = $state({ message: '' });
const id = $derived(props.product.id);

// The store sends the stock of a published product only, and one can be published while the page is open.
const watched = $derived(props.product.published ? id : undefined);
$effect(() => (watched === undefined ? undefined : stock.watch(watched)));
const live = $derived(stock.newest?.productId === watched ? stock.newest?.variants : undefined);
const stockOf = (variant: { id: string; stock: number }) =>
  live?.find((one) => one.id === variant.id)?.stock ?? variant.stock;

const isNew = $derived(router.url.searchParams.get('done') === 'created' && !said.message && !form.refusal);

/** Sends one of the forms, and empties it afterwards if it is one that adds something. */
async function run(message: string, send: () => Promise<Refusal | undefined>, element?: HTMLFormElement) {
  said.message = message;
  if (await form.run(send)) element?.reset();
}

function sendStock(event: Event) {
  const element = event.target as HTMLFormElement;
  const changes = readStock(new FormData(element));
  if (typeof changes === 'string') return form.refuse(changes);
  void run('The stock was changed.', () => changeStock(changes), element);
}

function save(event: Event) {
  const { fields, rows } = readForm(new FormData(event.target as HTMLFormElement));
  const { refusal, variants, atRows } = changedVariants(rows, rowsOf(props.product));
  void run('The product was saved.', async () => {
    if (refusal) return refusal;
    // Null empties the badge.
    const changes = { ...fields, badge: fields.badge || null };
    return atRows(await saveProduct({ id, changes, ...(variants.length > 0 && { variants }) }));
  });
}

function upload(event: Event) {
  const element = event.target as HTMLFormElement;
  const sent = new FormData(element);
  const photo = sent.get('photo');
  if (!(photo instanceof File) || photo.size === 0) return form.refuse('Choose a PNG or a JPEG picture');
  void run('The photo was added.', () => addPhoto(id, String(sent.get('alt') ?? ''), photo), element);
}
</script>

<template>
  <h1>{{ product.name }}</h1>
  <p v-if="product.published"><a :href="`/products/${product.slug}`">See it in the store</a></p>
  <p v-else class="quiet">Not published: only an admin sees it.</p>
  <p v-if="form.done || isNew" class="done" role="status">{{ form.done ? said.message : 'The product was created.' }}</p>
  <Refused :refusal="form.refusal" />

  <h2>Stock</h2>
  <form @submit.prevent="sendStock">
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
          <tr v-for="variant in product.variants" :key="variant.id">
            <th scope="row">{{ variant.sku }}</th>
            <td><output>{{ stockOf(variant) }}</output></td>
            <td><ChangeBy :variant="variant" /></td>
          </tr>
        </tbody>
      </table>
    </div>
    <button :disabled="form.pending">Change the stock</button>
  </form>

  <h2>Fields</h2>
  <form v-if="choices.current" class="wide" @submit.prevent="save">
    <ProductFields
      :fields="fieldsOf(product)"
      :rows="rowsOf(product)"
      :choices="choices.current.categories"
      :refusal="form.refusal"
      :variants="product.variants"
    />
    <button :disabled="form.pending">Save the product</button>
  </form>
  <Waiting v-else :on="choices" />

  <h2>Photos</h2>
  <ul v-if="product.photos.length > 0" class="photos">
    <li v-for="photo in product.photos" :key="photo.id">
      <img :src="photo.url" :alt="photo.alt" />
      <button
        :aria-label="`Remove the photo: ${photo.alt}`"
        :disabled="form.pending"
        @click="run('The photo was removed.', () => removePhoto(photo.id))"
      >
        Remove
      </button>
    </li>
  </ul>
  <p v-else>No photo yet.</p>
  <form class="wide" @submit.prevent="upload">
    <Field label="What the photo shows" name="alt" required maxlength="200" />
    <Field
      label="Photo"
      name="photo"
      type="file"
      required
      accept="image/png,image/jpeg"
      hint="A PNG or a JPEG of 5 MB at most. Eight photos at most."
    />
    <button :disabled="form.pending">Upload</button>
  </form>
</template>

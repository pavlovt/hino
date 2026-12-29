import type { FormEvent } from 'react';
import { $effect, $state, useFactory } from '@re-runes/react';
import type { EditedProduct } from 'store-documents/admin';
import type { Refusal } from 'store-client/client';
import { Field } from '../../components/Field';
import { NotFound, Waiting } from '../../components/Waiting';
import { addPhoto, changeStock, createProduct, removePhoto, saveProduct } from 'store-client/admin-actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import { AdminPage, Refused } from './AdminPage';
import { changedVariants, emptyRow, fieldsOf, readForm, rowsOf } from './product-form';
import { ProductFields } from './ProductFields';
import { ChangeBy } from './StockPage';
import { readStock } from './stock-form';

/** `/admin/products/new` */
export function NewProductPage() {
  const { choices } = shop.admin;
  const form = useFactory(() => new Submission());
  const categories = choices.current?.categories ?? [];

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { fields, rows } = readForm(new FormData(event.currentTarget));
    const { refusal, variants, atRows } = changedVariants(rows);
    void form.run(
      async () => refusal ?? atRows(await createProduct({ ...fields, badge: fields.badge || null, variants })),
    );
  }

  return (
    <AdminPage on={choices}>
      <title>New product | Admin | Hino Store</title>
      <h1>New product</h1>
      <Refused refusal={form.refusal} />
      <form className="wide" onSubmit={send}>
        <ProductFields
          fields={{
            name: '',
            slug: '',
            description: '',
            badge: '',
            categoryId: categories[0]?.id ?? '',
            published: false,
          }}
          rows={[emptyRow(), emptyRow(), emptyRow()]}
          choices={categories}
          refusal={form.refusal}
        />
        <button disabled={form.pending}>Create the product</button>
      </form>
    </AdminPage>
  );
}

/** `/admin/products/:id` */
export function AdminProductPage({ id }: { id: string }) {
  const { product: answer } = shop.admin;
  const product = answer.current?.admin?.product;
  return (
    <AdminPage on={answer}>
      {product?.id === id ? <Editor product={product} /> : <NotFound message="No such product" />}
    </AdminPage>
  );
}

function Editor({ product }: { product: EditedProduct }) {
  const { admin, router } = shop;
  const { choices, stock } = admin;
  // One for the four forms: a message is about what was sent last.
  const form = useFactory(() => new Submission());
  const said = $state({ message: '' });
  const { id, published } = product;

  // The store has no live stock of a product that is not published. It is followed as soon as it is.
  $effect(() => (published ? shop.admin.stock.watch(id) : undefined));
  const live = stock.newest?.productId === id ? stock.newest.variants : [];
  const stockOf = (variant: { id: string; stock: number }) =>
    live.find((one) => one.id === variant.id)?.stock ?? variant.stock;

  const isNew = router.url.searchParams.get('done') === 'created' && !said.message && !form.refusal;

  /** Sends one of the forms, and empties it afterwards if it is one that adds something. */
  async function run(message: string, send: () => Promise<Refusal | undefined>, element?: HTMLFormElement) {
    said.message = message;
    if (await form.run(send)) element?.reset();
  }

  function sendStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const changes = readStock(new FormData(event.currentTarget));
    if (typeof changes === 'string') return form.refuse(changes);
    void run('The stock was changed.', () => changeStock(changes), event.currentTarget);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { fields, rows } = readForm(new FormData(event.currentTarget));
    const { refusal, variants, atRows } = changedVariants(rows, rowsOf(product));
    void run('The product was saved.', async () => {
      if (refusal) return refusal;
      // Null empties the badge.
      const changes = { ...fields, badge: fields.badge || null };
      return atRows(await saveProduct({ id, changes, ...(variants.length > 0 && { variants }) }));
    });
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const sent = new FormData(event.currentTarget);
    const photo = sent.get('photo');
    if (!(photo instanceof File) || photo.size === 0) return form.refuse('Choose a PNG or a JPEG picture');
    void run('The photo was added.', () => addPhoto(id, String(sent.get('alt') ?? ''), photo), event.currentTarget);
  }

  return (
    <>
      <title>{`${product.name} | Admin | Hino Store`}</title>
      <h1>{product.name}</h1>
      {product.published ? (
        <p>
          <a href={`/products/${product.slug}`}>See it in the store</a>
        </p>
      ) : (
        <p className="quiet">Not published: only an admin sees it.</p>
      )}
      {(form.done || isNew) && (
        <p className="done" role="status">
          {form.done ? said.message : 'The product was created.'}
        </p>
      )}
      <Refused refusal={form.refusal} />

      <h2>Stock</h2>
      <form onSubmit={sendStock}>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">SKU</th>
                <th scope="col">In stock</th>
                <th scope="col">Change by</th>
              </tr>
            </thead>
            <tbody>
              {product.variants.map((variant) => (
                <tr key={variant.id}>
                  <th scope="row">{variant.sku}</th>
                  <td>
                    <output>{stockOf(variant)}</output>
                  </td>
                  <td>
                    <ChangeBy variant={variant} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button disabled={form.pending}>Change the stock</button>
      </form>

      <h2>Fields</h2>
      {choices.current ? (
        <form className="wide" onSubmit={save}>
          <ProductFields
            fields={fieldsOf(product)}
            rows={rowsOf(product)}
            choices={choices.current.categories}
            refusal={form.refusal}
            variants={product.variants}
          />
          <button disabled={form.pending}>Save the product</button>
        </form>
      ) : (
        <Waiting on={choices} />
      )}

      <h2>Photos</h2>
      {product.photos.length > 0 ? (
        <ul className="photos">
          {product.photos.map((photo) => (
            <li key={photo.id}>
              <img src={photo.url} alt={photo.alt} />
              <button
                aria-label={`Remove the photo: ${photo.alt}`}
                disabled={form.pending}
                onClick={() => void run('The photo was removed.', () => removePhoto(photo.id))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>No photo yet.</p>
      )}
      <form className="wide" onSubmit={upload}>
        <Field label="What the photo shows" name="alt" required maxLength={200} />
        <Field
          label="Photo"
          name="photo"
          type="file"
          required
          accept="image/png,image/jpeg"
          hint="A PNG or a JPEG of 5 MB at most. Eight photos at most."
        />
        <button disabled={form.pending}>Upload</button>
      </form>
    </>
  );
}

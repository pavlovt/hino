import { type FormEvent, Fragment } from 'react';
import { useFactory } from '@re-runes/react';
import { Field } from '../../components/Field';
import { changeStock } from '../../store/admin-actions';
import { withParams } from '../../store/filters';
import { shop } from '../../store/instance.rune';
import { Submission } from '../../store/submission.rune';
import { AdminPage, Refused } from './AdminPage';
import { readStock } from './stock-form';

/** `/admin`: the products with the least stock first. */
export function StockPage() {
  const { admin, router } = shop;
  const { text, maxStock, published } = admin.filter();
  return (
    <AdminPage on={admin.products}>
      <title>Products | Admin | Hino Store</title>
      <h1>Products</h1>
      <form className="filters" method="get">
        {/* New fields for a new address, so that they show what it says. */}
        <Fragment key={router.url.search}>
          <Field label="Name or SKU" name="text" type="search" defaultValue={text} />
          <Field label="Stock at most" name="maxStock" type="number" min={0} defaultValue={maxStock ?? ''} />
          <div className="field">
            <label htmlFor="published">In the store</label>
            <select id="published" name="published" defaultValue={published}>
              <option value="">All</option>
              <option value="yes">Published</option>
              <option value="no">Not published</option>
            </select>
          </div>
        </Fragment>
        <button>Filter</button>
      </form>
      {/* A new one for a new address: neither a message nor a change that was typed goes with it. */}
      <Stock key={router.url.search} />
    </AdminPage>
  );
}

function Stock() {
  const { admin, router, session } = shop;
  const form = useFactory(() => new Submission());
  const list = admin.products.current?.admin?.products;

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const changes = readStock(new FormData(element));
    if (typeof changes === 'string') return form.refuse(changes);
    // Emptied, so that no change is sent again.
    if (await form.run(() => changeStock(changes))) element.reset();
  }

  return (
    <>
      {form.done && (
        <p className="done" role="status">
          The stock was changed.
        </p>
      )}
      <Refused refusal={form.refusal} />
      {list && list.items.length > 0 ? (
        <>
          <p className="quiet">Products found: {list.total}. The least stock first.</p>
          <form onSubmit={(event) => void send(event)} aria-busy={admin.products.loading}>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Product</th>
                    <th scope="col">SKU</th>
                    <th scope="col">Price</th>
                    <th scope="col">Stock</th>
                    <th scope="col">Change by</th>
                  </tr>
                </thead>
                {list.items.map((product) => (
                  <tbody key={product.id}>
                    {product.variants.map((variant, i) => (
                      <tr key={variant.id}>
                        {i === 0 && (
                          <th scope="rowgroup" rowSpan={product.variants.length}>
                            <a href={`/admin/products/${product.id}`}>{product.name}</a>
                            <small>{product.category.name}</small>
                            {!product.published && <small>Not published</small>}
                          </th>
                        )}
                        <td>{variant.sku}</td>
                        <td>{session.money(variant.price)}</td>
                        <td>{variant.stock}</td>
                        <td>
                          <ChangeBy variant={variant} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
            <button disabled={form.pending}>Change the stock</button>
          </form>
        </>
      ) : (
        <p>No products to show.</p>
      )}
      {list?.next && (
        <p>
          <a href={withParams(router.url, { after: list.next })}>More</a>
        </p>
      )}
    </>
  );
}

/** The field of one variant, for `readStock`. */
export function ChangeBy({ variant }: { variant: { id: string; sku: string } }) {
  return <input type="number" step={1} name={`by:${variant.id}`} aria-label={`Change the stock of ${variant.sku} by`} />;
}

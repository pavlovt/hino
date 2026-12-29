// The mutations of the admin. As in `actions.ts`, each writes the answer where a query asks for the same fields, and names
// the group that it made old, so that the shop shows the change without a reload. A refusal is returned, not thrown.
import { type GraphqlFault, refusalIn } from 'hinojs/client';
import type { VariablesOf } from 'gql.tada';
import {
  ChangeStock,
  CreateProduct,
  RemovePhoto,
  SaveProduct,
  ShipOrder,
  type EditedProduct,
} from 'store-documents/admin';
import { gql, refused, type Refusal } from './client';
import { sessionEnded } from './actions';
import { orderLists, products, visitor } from './groups';
import { shop } from './shop.rune';

const { admin, router, session } = shop;

type Write = ReturnType<typeof visitor.begin>;

/** The session has ended since the page was opened: to the sign-in, and from there back to the page that is open. */
const signInAgain = () => sessionEnded(router.url.pathname + router.url.search);

/** What was refused, for the form. Nothing when the admin has left meanwhile. */
function refusalFor(write: Write, errors: readonly GraphqlFault[]): Refusal | undefined {
  if (errors.length === 0 || write.cleared) return undefined;
  const refusal = refused(errors);
  if (!refusal) throw new Error('The change could not be made');
  return pageRefusal(refusal);
}

/** Without a session, the page is left. Who is no admin may be another visitor by now: the header asks, as for a query. */
function pageRefusal(refusal: Refusal): Refusal | undefined {
  if (refusal.status === 403) void session.layout.invalidate();
  if (refusal.status !== 401) return refusal;
  signInAgain();
  return undefined;
}

/** After the `invalidate()` of the group: what is written is not asked for again. */
const productIs = (write: Write, product: EditedProduct) =>
  write.set(admin.product, { admin: { product } }, { for: { id: product.id } });

/** All of the changes or none. It ends when the page has the new numbers. */
export async function changeStock(changes: VariablesOf<typeof ChangeStock>['changes']) {
  const write = visitor.begin();
  const { errors } = await gql.send(ChangeStock, { changes }, { partial: true });
  const refusal = refusalFor(write, errors);
  // After a refusal too: there may be fewer than the page says.
  await products.invalidate();
  return refusal;
}

/** Creates a product and goes to its page. */
export async function createProduct(input: VariablesOf<typeof CreateProduct>['input']) {
  const write = visitor.begin();
  const { data, errors } = await gql.send(CreateProduct, { input }, { partial: true });
  const created = data?.createProduct;
  if (!created) return refusalFor(write, errors);
  void products.invalidate();
  if (!write.cleared) router.go(`/admin/products/${created.id}?done=created`);
  return undefined;
}

type Saved = Omit<VariablesOf<typeof SaveProduct>, 'withVariants'>;

/** Saves the fields, and the variants when there are any. One can be done while the other is refused. */
export async function saveProduct(variables: Saved): Promise<Refusal | undefined> {
  const write = visitor.begin();
  const withVariants = variables.variants !== undefined;
  const { data, errors } = await gql.send(SaveProduct, { ...variables, withVariants }, { partial: true });
  // The variants are saved after the fields, so their answer is the newer one.
  const saved = data?.variants ?? data?.fields;
  if (saved) {
    void products.invalidate();
    productIs(write, saved);
  }
  const refusal = refusalFor(write, errors);
  if (!refusal || !saved) return refusal;
  const half = data?.fields
    ? 'The fields were saved, but the variants were not. '
    : 'The variants were saved, but the fields were not. ';
  return { ...refusal, message: half + (refusal.message ?? '') };
}

/** The upload is a plain route. Its answer is the photo alone, so the product is asked for again. */
export async function addPhoto(productId: string, alt: string, photo: File) {
  const write = visitor.begin();
  // The route reads the parts in this order.
  const body = new FormData();
  body.set('alt', alt);
  body.set('photo', photo);
  const response = await fetch(`/api/products/${encodeURIComponent(productId)}/photos`, { method: 'POST', body });
  const refusal = await refusalIn(response);
  const shown = refusal && !write.cleared ? pageRefusal(refusal) : undefined;
  // After a refusal too: another admin may have added the last one that there is room for.
  await products.invalidate();
  // An answer of 500 is no refusal, and no photo either.
  if (!response.ok && !refusal && !write.cleared) throw new Error(`The upload failed with status ${response.status}`);
  return shown && { ...shown, message: shown.message ?? 'The photo was not accepted' };
}

export async function removePhoto(id: string) {
  const write = visitor.begin();
  const { data, errors } = await gql.send(RemovePhoto, { id }, { partial: true });
  const product = data?.removePhoto;
  const refusal = refusalFor(write, errors);
  // After a refusal too: the photo may be gone.
  void products.invalidate();
  if (product) productIs(write, product);
  return refusal;
}

/** The stock went at the checkout, so no product changes. */
export async function shipOrder(id: string) {
  const write = visitor.begin();
  const { data, errors } = await gql.send(ShipOrder, { id }, { partial: true });
  const order = data?.shipOrder;
  const refusal = refusalFor(write, errors);
  void orderLists.invalidate();
  // It may have another state by now.
  if (!order || !write.set(admin.order, { admin: { order } }, { for: { id } })) void admin.order.invalidate();
  return refusal;
}

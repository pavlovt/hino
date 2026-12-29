// The mutations of the admin. As in `actions.ts`, each writes the answer where a query asks for the same fields, and names
// the group that it made old, so that the shop shows the change without a reload. A refusal is returned, not thrown.
import type { GraphqlFault } from 'hinojs/client';
import type { VariablesOf } from 'gql.tada';
import {
  ChangeStock,
  CreateProduct,
  RemovePhoto,
  SaveProduct,
  ShipOrder,
  type EditedProduct,
} from 'store-documents/admin';
import { gql, refusedBy, refusedUpload, type Refusal } from '../client';
import { asker, sessionEnded } from './actions';
import { orderLists, products, visitor } from './groups';
import { shop } from './instance.rune';

const { admin, router } = shop;

/** The session has ended since the page was opened: to the sign-in, and from there back to the page that is open. */
const signInAgain = () => sessionEnded(router.url.pathname + router.url.search);

/**
 * Whoever may not change may not look either: another account signed in in another tab, or the role was taken away. The
 * header asks who is here, and the pages of the admin ask again, which shows the refusal in their place.
 */
function mayNot() {
  void shop.session.layout.invalidate();
  void visitor.invalidate();
}

/** What was refused, for the form. Nothing when the admin has left meanwhile. */
function refusalFor(isHere: () => boolean, errors: readonly GraphqlFault[]): Refusal | undefined {
  if (errors.length === 0 || !isHere()) return undefined;
  const refusal = refusedBy(errors);
  if (!refusal) throw new Error('The change could not be made');
  if (refusal.status === 403) mayNot();
  if (refusal.status !== 401) return refusal;
  signInAgain();
  return undefined;
}

/** After the `invalidate()` of the group: what is written is not asked for again. */
const productIs = (product: EditedProduct) => admin.product.set({ admin: { product } }, { for: { id: product.id } });

/** All of the changes or none. It ends when the page has the new numbers. */
export async function changeStock(changes: VariablesOf<typeof ChangeStock>['changes']) {
  const isHere = asker();
  const { errors } = await gql.send(ChangeStock, { changes }, { partial: true });
  const refusal = refusalFor(isHere, errors);
  // After a refusal too: there may be fewer than the page says.
  await products.invalidate();
  return refusal;
}

/** Creates a product and goes to its page. */
export async function createProduct(input: VariablesOf<typeof CreateProduct>['input']) {
  const isHere = asker();
  const { data, errors } = await gql.send(CreateProduct, { input }, { partial: true });
  const created = data?.createProduct;
  if (!created) return refusalFor(isHere, errors);
  void products.invalidate();
  if (isHere()) router.go(`/admin/products/${created.id}?done=created`);
  return undefined;
}

type Saved = Omit<VariablesOf<typeof SaveProduct>, 'withVariants'>;

/** Saves the fields, and the variants when there are any. One can be done while the other is refused. */
export async function saveProduct(variables: Saved): Promise<Refusal | undefined> {
  const isHere = asker();
  const withVariants = variables.variants !== undefined;
  const { data, errors } = await gql.send(SaveProduct, { ...variables, withVariants }, { partial: true });
  // The variants are saved after the fields, so their answer is the newer one.
  const saved = data?.variants ?? data?.fields;
  if (saved) {
    void products.invalidate();
    if (isHere()) productIs(saved);
  }
  const refusal = refusalFor(isHere, errors);
  if (!refusal || !saved) return refusal;
  const half = data?.fields
    ? 'The fields were saved, but the variants were not. '
    : 'The variants were saved, but the fields were not. ';
  return { ...refusal, message: half + refusal.message };
}

/** The upload is a plain route. Its answer is the photo alone, so the product is asked for again. */
export async function addPhoto(productId: string, alt: string, photo: File) {
  const isHere = asker();
  // The route reads the parts in this order.
  const body = new FormData();
  body.set('alt', alt);
  body.set('photo', photo);
  const response = await fetch(`/api/products/${encodeURIComponent(productId)}/photos`, { method: 'POST', body });
  const refusal = response.ok ? undefined : await refusedUpload(response);
  if (refusal && !isHere()) return undefined;
  if (refusal?.status === 401) {
    signInAgain();
    return undefined;
  }
  if (refusal?.status === 403) mayNot();
  // After a refusal too: another admin may have added the last one that there is room for.
  await products.invalidate();
  return refusal;
}

export async function removePhoto(id: string) {
  const isHere = asker();
  const { data, errors } = await gql.send(RemovePhoto, { id }, { partial: true });
  const product = data?.removePhoto;
  const refusal = refusalFor(isHere, errors);
  // After a refusal too: the photo may be gone.
  void products.invalidate();
  if (product && isHere()) productIs(product);
  return refusal;
}

/** The stock went at the checkout, so no product changes. */
export async function shipOrder(id: string) {
  const isHere = asker();
  const { data, errors } = await gql.send(ShipOrder, { id }, { partial: true });
  const order = data?.shipOrder;
  const refusal = refusalFor(isHere, errors);
  void orderLists.invalidate();
  if (order && isHere()) admin.order.set({ admin: { order } }, { for: { id } });
  // It may have another state by now.
  else void admin.order.invalidate();
  return refusal;
}

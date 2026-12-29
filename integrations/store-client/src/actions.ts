// The mutations of the shop; those of the admin are in `admin-actions.ts`. Each sends, writes the answer where a query
// asks for the same fields, and names the group of resources that it made old (`groups.ts`).
import type { VariablesOf } from 'gql.tada';
import { gql, refused, type Refusal } from './client';
import { SignIn, SignOut, SignUp } from 'store-documents/account';
import { AddToCart, ApplyVoucher, ChangeCart, type CartAnswer } from 'store-documents/cart';
import { AddReview } from 'store-documents/catalogue';
import { CancelOrder, Checkout, PayOrder, type Order } from 'store-documents/orders';
import { orderLists, products, visitor } from './groups';
import { shop } from './shop.rune';

const { orders, product, router, session } = shop;

export const signInFirst = (path: string) => `/sign-in?next=${encodeURIComponent(path)}`;

// Each mutation of the visitor begins with `visitor.begin()`. Its `set()` writes nothing when a later mutation has already
// written there, whose answer is the newer one, nor after `clear()`, when another visitor may be here: `cleared` says so.
type Write = ReturnType<typeof visitor.begin>;

/** The cart is in three answers: the cart's page, the header and the checkout. */
function cartIs(write: Write, cart: CartAnswer | null) {
  if (write.set(shop.cart, { cart })) {
    session.cartIs(cart);
  } else {
    // The answer is of the last visitor, or not the newest, so what is in the cart now is not known.
    void session.layout.invalidate();
    void shop.cart.invalidate();
  }
  // Its fields are others, so it cannot be written. Not `invalidate()`: the old lines would show for a moment.
  shop.checkout.clear();
}

/**
 * The session has ended since the page was opened: to the sign-in, and from there back.
 *
 * Here and below the page is left first, and what belongs to it is dropped after that: `clear()` then asks for nothing
 * that only the old page read.
 */
export function sessionEnded(path: string) {
  router.go(signInFirst(path));
  session.enters(null, null);
}

/** For what a mutation threw. Any other error is thrown again. */
function signInAgain(thrown: unknown, path: string): void {
  if (refused(thrown)?.status !== 401) throw thrown;
  sessionEnded(path);
}

/**
 * For the effect of a page whose query found nobody signed in. A guest only goes to the sign-in, and keeps the cart. If
 * the header still names somebody, the session has ended, and what is left of that visitor goes too.
 */
export function noSession(path: string) {
  // After the effect, which would follow what is read here.
  queueMicrotask(() => {
    router.go(signInFirst(path), { replace: true });
    if (session.viewer) session.enters(null, null);
  });
}

/** What was refused may be so because the page is old: `gql.send(...).catch(askAgain(shop.cart))`. */
const askAgain =
  (resource: { invalidate(): Promise<void> }) =>
  (thrown: unknown): never => {
    void resource.invalidate();
    throw thrown;
  };

/** Writes the cart that a mutation answers. */
async function cartFrom(answer: Promise<CartAnswer | null>) {
  const write = visitor.begin();
  cartIs(write, await answer);
}

export async function addToCart(variables: VariablesOf<typeof AddToCart>) {
  const answer = gql.send(AddToCart, variables).catch(askAgain(product.details));
  await cartFrom(answer.then((data) => data.addToCart));
}

export async function changeCart(changes: VariablesOf<typeof ChangeCart>['changes']) {
  const answer = gql.send(ChangeCart, { changes }).catch(askAgain(shop.cart));
  await cartFrom(answer.then((data) => data.changeCart));
}

export async function applyVoucher(code: string) {
  const answer = gql.send(ApplyVoucher, { code }).catch(askAgain(shop.cart));
  await cartFrom(answer.then((data) => data.applyVoucher));
}

/** Orders the cart and goes to the order. A refusal is returned, not thrown: see below. */
export async function placeOrder(input: VariablesOf<typeof Checkout>['input']): Promise<Refusal | undefined> {
  // `payment` can fail while `order` is there, and then the order is placed. So the errors are looked at only without one.
  const write = visitor.begin();
  const { data, errors } = await gql.send(Checkout, { input }, { partial: true });
  const placed = data?.checkout;
  if (write.cleared) {
    // Neither the order nor a refusal is for the one who is here now.
    cartIs(write, null);
    void products.invalidate();
    void orderLists.invalidate();
    return undefined;
  }
  if (!placed) {
    const refusal = refused(errors);
    if (!refusal) throw new Error('The order could not be placed');
    if (refusal.status === 401) {
      sessionEnded('/checkout');
      return undefined;
    }
    // The cart may be another one by now: a price, or the stock.
    void shop.checkout.invalidate();
    return refusal;
  }
  router.go(`/account/orders/${placed.order.id}${placed.payment ? '' : '?payment=failed'}`);
  cartIs(write, null);
  shop.account.clear();
  orderLists.clear();
  void products.invalidate();
  return undefined;
}

/** A payment has ended, which only the page of its order sees: who has paid may review what is in the order. */
export function paymentEnded() {
  void orderLists.invalidate();
  void products.invalidate();
}

/**
 * Sends a mutation of an order, and writes its answer for that order, which is no longer on the page if the visitor went
 * to another one.
 */
async function changeOrder(id: string, send: () => Promise<Order | null>) {
  const write = visitor.begin();
  try {
    const order = await send();
    if (!order || !write.set(orders.one, { viewer: { order } }, { for: { id } })) void orders.one.invalidate();
    void orderLists.invalidate();
    void products.invalidate();
  } catch (thrown) {
    if (write.cleared) return;
    // It may have another state by now, which is why it was refused.
    if (refused(thrown)?.status !== 401) {
      void orders.one.invalidate();
      void orderLists.invalidate();
    }
    signInAgain(thrown, `/account/orders/${id}`);
  }
}

export async function payOrder(variables: VariablesOf<typeof PayOrder>) {
  await changeOrder(variables.id, async () => (await gql.send(PayOrder, variables)).payOrder);
}

export async function cancelOrder(id: string) {
  await changeOrder(id, async () => (await gql.send(CancelOrder, { id })).cancelOrder);
}

export async function addReview(slug: string, input: VariablesOf<typeof AddReview>['input']) {
  const write = visitor.begin();
  try {
    // The answer has the new average, but not the reviews that the page lists. So it is not written, and all is asked again.
    await gql.send(AddReview, { input });
    void products.invalidate();
  } catch (thrown) {
    if (!write.cleared) signInAgain(thrown, `/products/${slug}`);
  }
}

export async function signIn(variables: VariablesOf<typeof SignIn>, next: string) {
  const { signIn } = await gql.send(SignIn, variables);
  // Before the next page, which may be one that a guest was sent away from.
  if (signIn) session.enters(signIn.viewer, signIn.cart);
  router.go(next);
}

export async function signUp(input: VariablesOf<typeof SignUp>['input'], next: string) {
  const { signUp } = await gql.send(SignUp, { input });
  if (signUp) session.enters(signUp.viewer, signUp.cart);
  router.go(next);
}

export async function signOut() {
  await gql.send(SignOut);
  router.go('/');
  session.enters(null, null);
}

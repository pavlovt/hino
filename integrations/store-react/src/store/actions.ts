// Every mutation: it sends, writes the answer where a query asks for the same fields, and names the group of resources
// that it made old (`groups.ts`).
import type { VariablesOf } from 'gql.tada';
import { gql, refused, refusedBy, type Refusal } from '../client';
import { SignIn, SignOut, SignUp } from 'store-documents/account';
import { AddToCart, ApplyVoucher, ChangeCart, type CartAnswer } from 'store-documents/cart';
import { AddReview } from 'store-documents/catalogue';
import { CancelOrder, Checkout, PayOrder, type Order } from 'store-documents/orders';
import { products, visitor } from './groups';
import { shop } from './instance.rune';
import type { LayoutAnswer } from './session.rune';

const { orders, product, router, session } = shop;

export const signInFirst = (path: string) => `/sign-in?next=${encodeURIComponent(path)}`;

/** Another number for each visitor. */
let visit = 0;

/**
 * Called before a request, gives what to ask when its answer is there: is the visitor who sent it still at the shop?
 * `clear()` drops the queries of the one who left, but nothing drops a mutation, and `set()` would show the next visitor
 * its answer.
 */
function asker() {
  const mine = visit;
  return () => mine === visit;
}

/** What a mutation of the last visitor did to the cart of this one is not known, so it is asked for again. */
function lateAnswer() {
  void session.layout.invalidate();
  void shop.cart.invalidate();
  shop.checkout.clear();
}

/** The cart is in three answers: the cart's page, the header and the checkout. */
function cartIs(cart: CartAnswer | null) {
  shop.cart.set({ cart });
  session.change({ cart });
  // Its fields are others, so it cannot be written. Not `invalidate()`: the old lines would show for a moment.
  shop.checkout.clear();
}

/** Somebody else is at the shop now. */
function visitorIs(viewer: LayoutAnswer['viewer'], cart: LayoutAnswer['cart']) {
  visit += 1;
  visitor.clear();
  session.change({ viewer, cart });
}

/**
 * The session has ended since the page was opened: to the sign-in, and from there back. Any other error is thrown.
 *
 * Here and below the page is left first, and what belongs to it is dropped after that: `clear()` then asks for nothing
 * that only the old page read.
 */
function signInAgain(thrown: unknown, path: string): void {
  if (refused(thrown)?.status !== 401) throw thrown;
  router.go(signInFirst(path));
  visitorIs(null, null);
}

/**
 * For the effect of a page whose query found nobody signed in. A guest only goes to the sign-in, and keeps the cart. If
 * the header still names somebody, the session has ended, and what is left of that visitor goes too.
 */
export function noSession(path: string) {
  // After the effect, which would follow what is read here.
  queueMicrotask(() => {
    router.go(signInFirst(path), { replace: true });
    if (session.viewer) visitorIs(null, null);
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
  const isHere = asker();
  const cart = await answer;
  if (isHere()) cartIs(cart);
  else lateAnswer();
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
  const isHere = asker();
  const { data, errors } = await gql.send(Checkout, { input }, { partial: true });
  const placed = data?.checkout;
  if (!isHere()) {
    // Neither the order nor a refusal is for the one who is here now.
    lateAnswer();
    void products.invalidate();
    return undefined;
  }
  if (!placed) {
    const refusal = refusedBy(errors);
    if (!refusal) throw new Error('The order could not be placed');
    if (refusal.status === 401) {
      router.go(signInFirst('/checkout'));
      visitorIs(null, null);
      return undefined;
    }
    // The cart may be another one by now: a price, or the stock.
    void shop.checkout.invalidate();
    return refusal;
  }
  router.go(`/account/orders/${placed.order.id}${placed.payment ? '' : '?payment=failed'}`);
  cartIs(null);
  shop.account.clear();
  orders.list.clear();
  void products.invalidate();
  return undefined;
}

/** A payment has ended, which only the page of its order sees: who has paid may review what is in the order. */
export function paymentEnded() {
  void orders.list.invalidate();
  void products.invalidate();
}

/**
 * Sends a mutation of an order, and writes its answer for that order, which is no longer on the page if the visitor went
 * to another one.
 */
async function changeOrder(id: string, send: () => Promise<Order | null>) {
  const isHere = asker();
  try {
    const order = await send();
    if (isHere() && order) orders.one.set({ viewer: { order } }, { for: { id } });
    else void orders.one.invalidate();
    void orders.list.invalidate();
    void products.invalidate();
  } catch (thrown) {
    if (isHere()) signInAgain(thrown, `/account/orders/${id}`);
  }
}

export async function payOrder(variables: VariablesOf<typeof PayOrder>) {
  await changeOrder(variables.id, async () => (await gql.send(PayOrder, variables)).payOrder);
}

export async function cancelOrder(id: string) {
  await changeOrder(id, async () => (await gql.send(CancelOrder, { id })).cancelOrder);
}

export async function addReview(slug: string, input: VariablesOf<typeof AddReview>['input']) {
  const isHere = asker();
  try {
    // The answer has the new average, but not the reviews that the page lists. So it is not written, and all is asked again.
    await gql.send(AddReview, { input });
    void product.reviews.invalidate();
    void products.invalidate();
  } catch (thrown) {
    if (isHere()) signInAgain(thrown, `/products/${slug}`);
  }
}

export async function signIn(variables: VariablesOf<typeof SignIn>, next: string) {
  const { signIn } = await gql.send(SignIn, variables);
  // Before the next page, which may be one that a guest was sent away from.
  if (signIn) visitorIs(signIn.viewer, signIn.cart);
  router.go(next);
}

export async function signUp(input: VariablesOf<typeof SignUp>['input'], next: string) {
  const { signUp } = await gql.send(SignUp, { input });
  if (signUp) visitorIs(signUp.viewer, signUp.cart);
  router.go(next);
}

export async function signOut() {
  await gql.send(SignOut);
  router.go('/');
  visitorIs(null, null);
}

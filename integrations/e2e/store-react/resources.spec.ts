// What the resources ask the store, and what they show meanwhile. Not in Hino's test, whose pages ask on the server.
import { request, type Page } from '@playwright/test';
import { addShirt, admin, cartLink, expect, fillCheckout, hold, open, openAsAda, openUnheard, operations, PASSWORD, signUp, test } from './page.js';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const cards = (page: Page) => page.getByRole('main').getByRole('article').getByRole('link');

test('a page of the shop is one request beside the header, and one that was seen is none', async ({ browser }) => {
  const page = await open(await browser.newContext());
  const asked = operations(page);
  await page.goto('/');
  await expect(heading(page, 'Hino Store')).toBeVisible();
  await expect(cards(page).first()).toBeVisible();
  expect(asked.sort()).toEqual(['Home', 'Layout']);

  asked.length = 0;
  await page.getByRole('link', { name: 'All products' }).click();
  await expect(cards(page)).toHaveCount(12);
  expect(asked).toEqual(['Catalogue']);

  await page.goBack();
  await expect(heading(page, 'Hino Store')).toBeVisible();
  await page.goForward();
  await expect(cards(page)).toHaveCount(12);
  expect(asked).toEqual(['Catalogue']);
});

test('the pages of a list by cursor, each a key of its own', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await page.goto('/products?sort=PRICE_UP');
  await expect(cards(page)).toHaveCount(12);
  const first = await cards(page).allInnerTexts();

  const asked = operations(page);
  await page.getByRole('link', { name: 'More', exact: true }).click();
  await expect(page).toHaveURL(/sort=PRICE_UP&after=/);
  await expect.poll(() => cards(page).allInnerTexts()).not.toEqual(first);
  expect(asked).toEqual(['Catalogue']);

  // Both pages were kept.
  await page.goBack();
  await expect.poll(() => cards(page).allInnerTexts()).toEqual(first);
  await page.goForward();
  await page.getByRole('link', { name: 'First page' }).click();
  await expect.poll(() => cards(page).allInnerTexts()).toEqual(first);
  expect(asked).toEqual(['Catalogue']);

  // A filter goes into the address, and the list of another category does not show under this one's name.
  await page.getByRole('checkbox', { name: 'In stock' }).check();
  await page.getByRole('main').getByLabel('Sort').selectOption('PRICE_DOWN');
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(/stock=1&sort=PRICE_DOWN$/);
  await page.getByRole('navigation', { name: 'Categories' }).getByRole('link', { name: 'Bags' }).click();
  await expect(heading(page, 'Bags')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'In stock' })).not.toBeChecked();
});

test('the search box suggests a moment after the last key', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const asked = operations(page);
  await page.getByLabel('Search the store').pressSequentially('lamps', { delay: 20 });
  const box = page.getByRole('banner').getByRole('list').filter({ hasText: '(category)' });
  await expect(box.getByRole('link', { name: 'Lamps (category)' })).toBeVisible();
  expect(asked).toEqual(['Suggestions']);

  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);

  await page.getByLabel('Search the store').fill('lamp');
  await box.getByRole('link', { name: 'Lamps (category)' }).click();
  await expect(heading(page, 'Lamps')).toBeVisible();
  await expect(box).toHaveCount(0);
});

test('a part of the home page that failed does not take the others with it', async ({ browser }) => {
  const page = await open(await browser.newContext());
  let failing = true;
  await page.route('**/api/graphql', async (route) => {
    if (!failing || !route.request().postData()!.includes('query Home')) return route.continue();
    const response = await route.fetch();
    const answer = await response.json();
    answer.data.bestRated = null;
    answer.errors = [{ message: 'Internal error', path: ['bestRated'], extensions: { code: 'INTERNAL_SERVER_ERROR', status: 500 } }];
    await route.fulfill({ response, json: answer });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'New in the store' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('A part of this page could not be loaded.');
  await expect(page.getByRole('heading', { name: 'Best rated' })).toHaveCount(0);

  failing = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Best rated' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('what is not there says so', async ({ browser }) => {
  const page = await openAsAda(browser);
  // Null without an error.
  await page.goto('/products/no-such-product');
  await expect(page.getByText('There is no such product')).toBeVisible();
  await page.goto('/categories/no-such-category');
  await expect(page.getByText('There is no such category')).toBeVisible();
  // An error of a field, with `data` beside it.
  await page.goto('/account/orders/00000000-0000-4000-8000-000000000000');
  await expect(heading(page, '404')).toBeVisible();
});

test('a new customer orders and reviews; who signs in next sees none of it', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await page.goto('/sign-up');
  await page.getByLabel('Name').fill('Emmy Noether');
  await page.getByLabel('Email').fill('ada@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create the account' }).click();
  // The address is taken.
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Email').fill('emmy@example.com');
  await page.getByRole('button', { name: 'Create the account' }).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Emmy Noether' })).toBeVisible();

  // The cart, the checkout and the account are asked for before the order, so that each has an old answer.
  await page.getByRole('link', { name: 'Emmy Noether' }).click();
  await expect(page.getByText('No orders to show.')).toBeVisible();
  await page.getByLabel('Search the store').fill('linen shirt');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('main').getByRole('link', { name: 'Linen shirt', exact: true }).click();
  await expect(page.getByText('You can review a product after you have bought it')).toBeVisible();
  await page.getByRole('radio', { name: /Size: S, Colour: Green/ }).check();
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(cartLink(page)).toHaveText('Cart (1)');
  await cartLink(page).click();
  await page.getByRole('link', { name: 'Go to checkout' }).click();

  // The store names the field that is wrong.
  await page.getByLabel('Street and number').fill('Main street 1');
  await page.getByLabel('Postcode').fill('91054');
  await page.getByLabel('City').fill('Erlangen');
  await page.getByLabel('Country, two letters').fill('D1');
  await page.getByLabel('Payment token').fill('pays');
  await page.getByRole('button', { name: /^Order and pay/ }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Country, two letters')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('City')).toHaveValue('Erlangen');
  await page.getByLabel('Country, two letters').fill('DE');
  await page.getByRole('button', { name: /^Order and pay/ }).click();
  await expect(page.getByRole('definition').filter({ hasText: /^Paid$/ })).toBeVisible();

  // The product was asked for before it was bought: `viewerCanReview` has changed.
  await page.getByRole('main').getByRole('link', { name: 'Linen shirt' }).click();
  await page.getByLabel('Title').fill('Just right');
  await page.getByRole('region', { name: /^Reviews/ }).getByRole('combobox').last().selectOption('5');
  await page.getByRole('button', { name: 'Send review' }).click();
  await expect(page.getByText('Thank you. Your review is saved.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Just right' })).toBeVisible();
  await expect(page.getByText('only once.')).toBeVisible();

  await page.getByRole('link', { name: 'Emmy Noether' }).click();
  await expect(page.getByRole('main')).toContainText('Erlangen');
  await expect(page.getByRole('row').filter({ hasText: 'Linen shirt' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount$/);
  await expect(page.getByText('Erlangen')).toHaveCount(0);

  await page.getByRole('link', { name: 'Create one' }).click();
  await page.getByLabel('Name').fill('Lise Meitner');
  await page.getByLabel('Email').fill('lise@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create the account' }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole('main')).toContainText('lise@example.com');
  await expect(page.getByText('No orders to show.')).toBeVisible();
  await expect(page.getByText('Erlangen')).toHaveCount(0);
});

test('the requests of a purchase', async ({ browser }) => {
  const page = await openAsAda(browser);
  const asked = operations(page);
  await addShirt(page, /Size: L, Colour: Red/);
  expect(asked.sort()).toEqual(['AddToCart', 'Layout', 'ProductDetails', 'StockChanged']);

  asked.length = 0;
  await cartLink(page).click();
  await page.getByRole('link', { name: 'Go to checkout' }).click();
  await expect(page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible();
  await expect(page.getByText('1 x Linen shirt').first()).toBeVisible();
  // The answer of `AddToCart` was written into the cart, which shows it and asks again behind it.
  expect(asked).toEqual(['CartDetails', 'CheckoutDetails']);

  asked.length = 0;
  await fillCheckout(page);
  await page.getByRole('button', { name: /^Order and pay/ }).click();
  await expect(page.getByRole('definition').filter({ hasText: /^Paid$/ })).toBeVisible();
  expect(asked.filter((name) => name !== 'OrderDetails')).toEqual(['Checkout']);
});

test('the fields of a filter show what the address says', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await page.goto('/categories/bags');
  const from = page.getByLabel('Price from');
  const inStock = page.getByRole('checkbox', { name: 'In stock' });
  await from.fill('10');
  await inStock.check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(/min=10/);
  await page.getByRole('navigation', { name: 'Categories' }).getByRole('link', { name: 'Bags' }).click();
  await expect(page).toHaveURL(/\/categories\/bags$/);
  await expect(from).toHaveValue('');
  await expect(inStock).not.toBeChecked();
  await page.goBack();
  await expect(from).toHaveValue('10');
  await expect(inStock).toBeChecked();
});

test('the stars of the reviews show what the address says', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await page.goto('/products/linen-shirt');
  const stars = page.getByRole('combobox', { name: 'Stars' });
  await stars.selectOption('4');
  await page.getByRole('region', { name: /^Reviews/ }).getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(/stars=4/);
  await expect(stars).toHaveValue('4');
  await page.goBack();
  await expect(page).toHaveURL(/linen-shirt$/);
  await expect(stars).toHaveValue('');
});

test('the states of the orders show what the address says', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await signUp(page, 'Mary Somerville', 'mary@example.com');
  await page.goto('/account');
  const paid = page.getByRole('checkbox', { name: 'Paid' });
  await paid.check();
  await page.getByRole('button', { name: 'Filter' }).click();
  await expect(page).toHaveURL(/status=PAID$/);
  await expect(paid).toBeChecked();
  await page.getByRole('banner').getByRole('link', { name: 'Mary Somerville' }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(paid).not.toBeChecked();
  await page.goBack();
  await expect(paid).toBeChecked();
});

test('a header that could not be loaded says so and is asked for again', async ({ browser }) => {
  const page = await open(await browser.newContext());
  let failing = true;
  await page.route('**/api/graphql', async (route) => {
    if (!failing || !route.request().postData()!.includes('query Layout')) return route.fallback();
    const error = { message: 'Internal error', extensions: { code: 'INTERNAL_SERVER_ERROR', status: 500 } };
    await route.fulfill({ json: { data: null, errors: [error] } });
  });
  await page.goto('/products');
  await expect(cards(page)).toHaveCount(12);
  const banner = page.getByRole('banner');
  await expect(banner.getByRole('alert')).toBeVisible();
  // It is not known who is here.
  await expect(banner.getByRole('link', { name: 'Sign in' })).toHaveCount(0);

  failing = false;
  await banner.getByRole('button', { name: 'Try again' }).click();
  await expect(banner.getByRole('link', { name: 'Bags' })).toBeVisible();
  await expect(banner.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(banner.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('main').getByText(/€\d/).first()).toBeVisible();
});

test('a session that has ended leaves nothing of the visitor in the header', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await open(context);
  const banner = page.getByRole('banner');
  await signUp(page, 'Sofia Kovalevskaya', 'sofia@example.com');
  for (const go of [
    () => banner.getByRole('link', { name: 'Sofia Kovalevskaya' }).click(),
    () => page.getByRole('link', { name: 'Go to checkout' }).click(),
  ]) {
    await addShirt(page, /Size: S, Colour: Green/);
    await expect(cartLink(page)).toHaveText(/[1-9]/);
    await cartLink(page).click();
    await expect(page.getByRole('link', { name: 'Go to checkout' })).toBeVisible();
    await page.waitForLoadState('networkidle');

    const cookies = await context.cookies();
    await context.clearCookies();
    await go();
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await expect(banner.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(cartLink(page)).toHaveText('Cart (0)');
    // Nothing of the account is left behind the header either.
    await cartLink(page).click();
    await expect(page.getByRole('main').getByText('Linen shirt')).toHaveCount(0);
    await context.addCookies(cookies);
  }
});

test('a guest who is sent to sign in keeps the cart', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await addShirt(page, /Size: S, Colour: Green/);
  await cartLink(page).click();
  await page.getByRole('link', { name: 'Go to checkout' }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await expect(cartLink(page)).toHaveText('Cart (1)');
});

test('a product can be reviewed as soon as its order is paid', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await signUp(page, 'Ida Rhodes', 'ida@example.com');
  await addShirt(page, /Size: S, Colour: Green/);
  await cartLink(page).click();
  await page.getByRole('link', { name: 'Go to checkout' }).click();
  await fillCheckout(page);
  await page.getByRole('button', { name: /^Order and pay/ }).click();

  // To the product before the payment has ended, and back.
  const shirt = page.getByRole('main').getByRole('link', { name: 'Linen shirt' });
  const answer = page.waitForResponse((response) => !!response.request().postData()?.includes('query ProductDetails'));
  await expect(page).toHaveURL(/\/account\/orders\//);
  await shirt.click();
  expect((await (await answer).json()).data.product.viewerCanReview).toBe(false);
  await expect(page.getByText('You can review a product after you have bought it')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('definition').filter({ hasText: /^Paid$/ })).toBeVisible();
  await shirt.click();
  await expect(page.getByLabel('Title')).toBeVisible();
});

test('an answer that comes after the visitor has left is not written', async ({ browser }) => {
  const page = await open(await browser.newContext());
  const signOut = page.getByRole('banner').getByRole('button', { name: 'Sign out' });
  await signUp(page, 'Hedy Lamarr', 'hedy@example.com');
  await addShirt(page, /Size: S, Colour: Green/);
  await expect(cartLink(page)).toHaveText('Cart (1)');

  const add = await hold(page, 'AddToCart');
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await add.answered;
  await signOut.click();
  await expect(cartLink(page)).toHaveText('Cart (0)');
  await add.release();
  await expect(cartLink(page)).toHaveText('Cart (0)');
  await cartLink(page).click();
  await expect(page.getByRole('main').getByText('Linen shirt')).toHaveCount(0);
});

test('an order that is placed after the visitor has left is not opened', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await signUp(page, 'Joan Clarke', 'joan@example.com');
  await addShirt(page, /Size: S, Colour: Green/);
  await cartLink(page).click();
  await page.getByRole('link', { name: 'Go to checkout' }).click();
  await fillCheckout(page);
  const order = await hold(page, 'Checkout');
  await page.getByRole('button', { name: /^Order and pay/ }).click();
  await order.answered;
  await page.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/$/);
  await order.release();
  await expect(page).toHaveURL(/\/$/);
  await expect(heading(page, 'Hino Store')).toBeVisible();
});

// The mutation is sent by hand, so that no page of the admin has a part in it. In the seed, every variant of this
// lamp is sold out.
test('the stock changes, and the open page shows it', async ({ browser, baseURL }) => {
  const page = await open(await browser.newContext());
  await page.goto('/products/leather-lamp');
  await expect(page.getByText('This product is sold out.')).toBeVisible();
  const blue = page.getByRole('radio', { name: /Colour: Blue/ });
  await expect(blue).toBeDisabled();

  const api = await request.newContext({ baseURL: baseURL!, extraHTTPHeaders: { origin: baseURL! } });
  const send = async (query: string, variables: object) => {
    const { errors } = await (await api.post('/api/graphql', { data: { query, variables } })).json();
    expect(errors).toBeUndefined();
  };
  await send('mutation ($email: String!, $password: String!) { signIn(email: $email, password: $password) { viewer { id } } }', {
    email: admin.email,
    password: PASSWORD,
  });
  await send('mutation ($changes: [StockChange!]!) { changeStock(changes: $changes) { id stock } }', {
    changes: [{ variantId: await blue.inputValue(), by: 3 }],
  });
  await api.dispose();

  // By the subscription, without a reload.
  await expect(page.getByRole('radio', { name: /Colour: Blue.*Only 3 left/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Add to cart' })).toBeVisible();
  await expect(page.getByText('This product is sold out.')).toHaveCount(0);
});

test('another tab hears of a sign-out and a sign-in at once', async ({ browser }) => {
  const context = await browser.newContext();
  const [anna, other] = [await open(context), await open(context)];
  await signUp(anna, 'Dora Maar', 'dora@example.com');
  await anna.getByRole('banner').getByRole('link', { name: 'Dora Maar' }).click();
  await expect(anna.getByRole('main')).toContainText('dora@example.com');
  await other.goto('/');
  await other.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  // Nothing is touched in the first tab: its page is an account's, so it goes to the sign-in.
  await expect(anna.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(anna.getByText('Dora Maar')).toHaveCount(0);
  await signUp(other, 'Vera Rubin', 'vera@example.com');
  await expect(anna.getByRole('banner').getByRole('link', { name: 'Vera Rubin' })).toBeVisible();
});

test('somebody else signs in, which no tab hears of: nothing of the last visitor stays', async ({ browser }) => {
  const context = await browser.newContext();
  const [anna, berta] = [await open(context), await openUnheard(context)];
  const banner = anna.getByRole('banner');
  await signUp(anna, 'Anna Atkins', 'anna@example.com');
  await addShirt(anna, /Size: S, Colour: Green/);
  await banner.getByRole('link', { name: 'Anna Atkins' }).click();
  await expect(anna.getByRole('main')).toContainText('anna@example.com');

  await berta.goto('/');
  await berta.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  await expect(berta.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  await signUp(berta, 'Berta Benz', 'berta@example.com');
  await addShirt(berta, /Size: S, Colour: Green/);
  await berta.getByRole('button', { name: 'Add to cart' }).click();
  await expect(cartLink(berta)).toHaveText('Cart (2)');

  // The account names no cart, so the header asks for its number.
  const asked = operations(anna);
  await anna.getByRole('link', { name: 'Hino Store' }).click();
  await banner.getByRole('link', { name: 'Anna Atkins' }).click();
  await expect(banner.getByRole('link', { name: 'Berta Benz' })).toBeVisible();
  await expect(anna.getByRole('main')).toContainText('berta@example.com');
  await expect(cartLink(anna)).toHaveText('Cart (2)');
  await expect(anna.getByText('Anna Atkins')).toHaveCount(0);
  await anna.waitForLoadState('networkidle');
  // Once for the news, and once for the new visitor: no loop.
  expect(asked.filter((name) => name === 'Account')).toHaveLength(2);
  expect(asked.filter((name) => name === 'Layout')).toHaveLength(1);

  // The same visitor changes the cart in the other tab.
  await berta.getByRole('button', { name: 'Add to cart' }).click();
  await expect(cartLink(berta)).toHaveText('Cart (3)');
  await cartLink(anna).click();
  await expect(cartLink(anna)).toHaveText('Cart (3)');

  // Signed out in the other tab: the page of the product says it.
  await berta.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  await expect(berta.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  await anna.getByRole('main').getByRole('link', { name: 'Linen shirt' }).first().click();
  await expect(banner.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(cartLink(anna)).toHaveText('Cart (0)');
  await expect(anna.getByRole('link', { name: 'Sign in to write a review' })).toBeVisible();

  // And a guest's header with the answer of somebody who is signed in.
  await signUp(berta, 'Clara Barton', 'clara@example.com');
  await anna.getByRole('link', { name: 'Hino Store' }).click();
  await cartLink(anna).click();
  await expect(banner.getByRole('link', { name: 'Clara Barton' })).toBeVisible();
});

test('a mutation that is under way when another visitor is found is late', async ({ browser }) => {
  const context = await browser.newContext();
  const [page, other] = [await open(context), await open(context)];
  await signUp(page, 'Mary Anning', 'anning@example.com');
  await addShirt(page, /Size: S, Colour: Green/);
  const add = await hold(page, 'AddToCart');
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await add.answered;

  await other.goto('/');
  await other.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  await expect(other.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  await signUp(other, 'Rosa Parks', 'rosa@example.com');
  await cartLink(page).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Rosa Parks' })).toBeVisible();
  await add.release();
  await expect(cartLink(page)).toHaveText('Cart (0)');
  await expect(page.getByRole('main').getByText('Linen shirt')).toHaveCount(0);
});

test('an older answer about the cart does not replace a newer one', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await page.goto('/products/linen-shirt');
  await page.getByRole('radio', { name: /Size: S, Colour: Green/ }).check();
  const first = await hold(page, 'AddToCart');
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await first.answered;
  // Another page has a form of its own, which does not wait for the first.
  await page.getByRole('link', { name: 'Hino Store' }).click();
  await page.goBack();
  await page.getByRole('radio', { name: /Size: S, Colour: Red/ }).check();
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(cartLink(page)).toHaveText('Cart (2)');
  await first.release();
  await expect(cartLink(page)).toHaveText('Cart (2)');
  await cartLink(page).click();
  await expect(page.getByRole('main').getByRole('spinbutton')).toHaveCount(2);
});

test('an order that was cancelled in another tab shows it when it is cancelled again', async ({ browser }) => {
  const page = await openAsAda(browser);
  await addShirt(page, /Size: S, Colour: Green/);
  await cartLink(page).click();
  await page.getByRole('link', { name: 'Go to checkout' }).click();
  await fillCheckout(page);
  await page.getByLabel('Payment token').fill('refused');
  await page.getByRole('button', { name: /^Order and pay/ }).click();
  await expect(page).toHaveURL(/\/account\/orders\//);
  const cancel = (tab: Page) => tab.getByRole('button', { name: 'Cancel the order' });
  await expect(cancel(page)).toBeVisible();

  const other = await open(page.context());
  await other.goto(page.url());
  await cancel(other).click();
  await expect(other.getByRole('definition').filter({ hasText: /^Cancelled$/ })).toBeVisible();

  await cancel(page).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Only an order that is not paid can be cancelled' })).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: /^Cancelled$/ })).toBeVisible();
  await expect(cancel(page)).toHaveCount(0);
});

test('a sign-out that failed says so', async ({ browser }) => {
  const page = await openAsAda(browser);
  const banner = page.getByRole('banner');
  await page.goto('/');
  await expect(banner.getByRole('link', { name: 'Ada Byron' })).toBeVisible();
  await page.route('**/api/graphql', (route) => {
    if (!route.request().postData()!.includes('mutation SignOut')) return route.fallback();
    const error = { message: 'Internal error', extensions: { code: 'INTERNAL_SERVER_ERROR', status: 500 } };
    return route.fulfill({ json: { data: null, errors: [error] } });
  });
  await banner.getByRole('button', { name: 'Sign out' }).click();
  await expect(banner.getByRole('alert')).toContainText('You may still be signed in');
  await expect(banner.getByRole('link', { name: 'Ada Byron' })).toBeVisible();
});

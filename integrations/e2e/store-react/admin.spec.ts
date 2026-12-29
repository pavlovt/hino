// The admin: that the shop shows a change without a reload, what a refusal leaves in a form, and what is kept.
import type { Page } from '@playwright/test';
import { addShirt, admin, cartLink, expect, expectLogged, fillCheckout, hold, open, openAsAda, openAsAdmin, openUnheard, operations, PASSWORD, signIn, signUp, test } from './page.js';

const link = (page: Page, name: string | RegExp) => page.getByRole('main').getByRole('link', { name, exact: true });
const adminLink = (page: Page) => page.getByRole('banner').getByRole('link', { name: 'Admin', exact: true });
const said = (page: Page, message: string) => expect(page.getByRole('status').filter({ hasText: message })).toBeVisible();

/** Fills and sends the search box of the header. */
async function search(page: Page, text: string) {
  await page.getByLabel('Search the store').fill(text);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('heading', { name: `Search for "${text}"` })).toBeVisible();
}

/** The start of a PNG of 3 x 2, which is what the store reads of it. */
function png() {
  const bytes = Buffer.alloc(40);
  bytes.write('\x89PNG\r\n\x1a\n', 'latin1');
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(3, 16);
  bytes.writeUInt32BE(2, 20);
  return bytes;
}

/** Goes to an address as a link of the app does, without a new document. */
const followLink = (page: Page, path: string) =>
  page.evaluate((href) => {
    const a = Object.assign(document.createElement('a'), { href });
    document.querySelector('main')!.append(a);
    a.click();
    a.remove();
  }, path);

test('who may open the admin: the server and the pages agree', async ({ browser, baseURL }) => {
  const guest = await browser.newContext();
  const answer = await guest.request.get(`${baseURL}/admin/orders?status=PAID`, { maxRedirects: 0 });
  expect(answer.status()).toBe(303);
  expect(answer.headers().location).toBe('/sign-in?next=%2Fadmin%2Forders%3Fstatus%3DPAID');
  const page = await open(guest);
  await page.goto('/admin/orders');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fadmin%2Forders$/);

  const customer = await openAsAda(browser);
  for (const path of ['/admin', '/admin/orders', '/admin/orders/x', '/admin/products/new', '/admin/products/x']) {
    expect((await customer.context().request.get(baseURL + path)).status()).toBe(403);
  }
  // Without the server's word, as with `pnpm dev`: the page finds out by its query.
  await customer.route('**/admin/products/new', async (route) =>
    route.fulfill({ response: await customer.context().request.get(`${baseURL}/`) }),
  );
  await customer.goto('/admin/products/new');
  await expect(customer.getByRole('heading', { name: '403' })).toBeVisible();
  await expect(customer.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
  await expect(adminLink(customer)).toHaveCount(0);

  const grace = await openAsAdmin(browser);
  expect((await grace.context().request.get(`${baseURL}/admin`)).status()).toBe(200);
});

test('a product is created, changed and taken out, and the shop shows each without a reload', async ({ browser }) => {
  const page = await openAsAdmin(browser);
  await page.goto('/');
  // The shop has old answers of all that is to change: home, the list, the search.
  await search(page, 'velvet curtain');
  await expect(page.getByText('No product matches.')).toBeVisible();

  await adminLink(page).click();
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'New product' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Velvet curtain');
  await page.getByLabel('Slug').fill('linen-shirt');
  await page.getByLabel('Published in the store').check();
  const row = page.getByRole('group', { name: 'New variant' });
  // The second row: the refusal has to name it, though it is the first that is sent.
  await row.nth(1).getByLabel('SKU').fill('CURTAIN-1');
  await row.nth(1).getByLabel(/^Price/).fill('a lot');
  await page.getByRole('button', { name: 'Create the product' }).click();
  await expect(page.getByRole('alert')).toContainText('variant 2 price: Give a price such as 12.90');
  await row.nth(1).getByLabel(/^Price/).fill('49,90');
  await page.getByRole('button', { name: 'Create the product' }).click();
  // The slug is taken. What was typed stays.
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Velvet curtain');
  await page.getByLabel('Slug').fill('velvet-curtain');
  await page.getByRole('button', { name: 'Create the product' }).click();
  await said(page, 'The product was created.');

  await search(page, 'velvet curtain');
  await link(page, 'Velvet curtain').click();
  await expect(page.getByText('from €49.90')).toBeVisible();
  await expect(page.getByText('This product is sold out.')).toBeVisible();
  await page.goBack();
  await page.goBack();

  // The stock, with something typed in the fields below, which stays.
  await page.getByLabel('Name', { exact: true }).fill('Velvet curtains');
  await page.getByLabel('Change the stock of CURTAIN-1 by').fill('4');
  await page.getByRole('button', { name: 'Change the stock' }).click();
  await said(page, 'The stock was changed.');
  await expect(page.getByRole('row').filter({ hasText: 'CURTAIN-1' }).getByRole('status')).toHaveText('4');
  await expect(page.getByLabel('Change the stock of CURTAIN-1 by')).toHaveValue('');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Velvet curtains');
  await page.getByLabel('Change the stock of CURTAIN-1 by').fill('-9');
  await page.getByRole('button', { name: 'Change the stock' }).click();
  await expect(page.getByRole('alert')).toContainText('There are not that many in stock');

  // One half is saved: the variant. A new one is shown as it is now, so it is not sent twice.
  await page.getByLabel('Slug').fill('linen-shirt');
  await row.getByLabel('SKU').fill('CURTAIN-2');
  await row.getByLabel(/^Price/).fill('59.90');
  await page.getByRole('button', { name: 'Save the product' }).click();
  await expect(page.getByRole('alert')).toContainText('The variants were saved, but the fields were not.');
  await expect(page.getByRole('group', { name: 'Variant CURTAIN-2' })).toBeVisible();
  await expect(row.getByLabel('SKU')).toHaveValue('');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Velvet curtains');

  await page.getByLabel('Slug').fill('velvet-curtains');
  await page.getByRole('group', { name: 'Variant CURTAIN-1' }).getByLabel(/^Price/).fill('39.90');
  await page.getByRole('button', { name: 'Save the product' }).click();
  await said(page, 'The product was saved.');
  await expect(page.getByRole('heading', { level: 1, name: 'Velvet curtains' })).toBeVisible();

  // A photo. What the server fails at is no refusal, and must not look as if it were done.
  await page.getByLabel('What the photo shows').fill('A red curtain');
  await page.getByLabel('Photo', { exact: true }).setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: png() });
  for (const [status, message] of [[502, 'Something went wrong. Try again.'], [413, 'The photo was not accepted']] as const) {
    await page.route('**/photos', (route) => route.fulfill({ status, body: '<h1>From a proxy</h1>' }), { times: 1 });
    await page.getByRole('button', { name: 'Upload' }).click();
    await expect(page.getByRole('alert')).toContainText(message);
    await expect(page.getByRole('status').filter({ hasText: 'The photo was added.' })).toHaveCount(0);
    await expect(page.getByLabel('What the photo shows')).toHaveValue('A red curtain');
  }
  expectLogged('502', '413');
  await page.getByRole('button', { name: 'Upload' }).click();
  await said(page, 'The photo was added.');
  await expect(page.getByLabel('What the photo shows')).toHaveValue('');

  await page.getByRole('link', { name: 'See it in the store' }).click();
  await expect(page).toHaveURL(/\/products\/velvet-curtains$/);
  await expect(page.getByText('from €39.90')).toBeVisible();
  await expect(page.getByRole('main').getByRole('img', { name: 'A red curtain' })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Remove the photo: A red curtain' }).click();
  await said(page, 'The photo was removed.');
  await expect(page.getByText('No photo yet.')).toBeVisible();

  await page.getByLabel('Published in the store').uncheck();
  await page.getByRole('button', { name: 'Save the product' }).click();
  await expect(page.getByText('Not published: only an admin sees it.')).toBeVisible();
  await search(page, 'velvet curtain');
  await expect(page.getByText('No product matches.')).toBeVisible();
});

test('an admin ships an order, and the lists say so', async ({ browser }) => {
  const customer = await open(await browser.newContext());
  await signUp(customer, 'Alice Ball', 'alice@example.com');
  await addShirt(customer, /Size: S, Colour: Green/);
  await cartLink(customer).click();
  await customer.getByRole('link', { name: 'Go to checkout' }).click();
  await fillCheckout(customer);
  await customer.getByRole('button', { name: /^Order and pay/ }).click();
  await expect(customer.getByRole('definition').filter({ hasText: /^Paid$/ })).toBeVisible();
  const id = customer.url().split('/').at(-1)!.replace(/\?.*/, '');

  const page = await openAsAdmin(browser);
  await page.goto('/admin/orders');
  const toShip = page.getByRole('link', { name: /^To be shipped: \d+$/ });
  await expect(toShip).toBeVisible();
  const before = Number((await toShip.innerText()).replace(/\D/g, ''));
  expect(before).toBeGreaterThan(0);

  // The lists are kept.
  await followLink(page, `/admin/orders/${id}`);
  await expect(page.getByText('(alice@example.com)')).toBeVisible();
  const asked = operations(page);
  await page.getByRole('button', { name: 'Ship the order' }).click();
  await said(page, 'The order was shipped.');
  await expect(page.getByRole('definition').filter({ hasText: /^Shipped$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ship the order' })).toHaveCount(0);
  // The answer was written, and nothing else is on the screen.
  expect(asked).toEqual(['ShipOrder']);
  await page.getByRole('link', { name: 'Back to the orders' }).click();
  await expect(toShip).toHaveText(`To be shipped: ${before - 1}`);
});

test('what an admin saw is not kept after the sign-out, and a late answer opens nothing', async ({ browser }) => {
  // A session of its own: this one ends.
  const page = await open(await browser.newContext());
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fadmin$/);
  await signIn(page, admin);
  const found = page.getByText(/^Products found: \d+\./);
  await expect(found).toBeVisible();
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Orders' }).click();
  await expect(page.getByRole('link', { name: /^To be shipped/ })).toBeVisible();
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'New product' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Late lamp');
  await page.getByLabel('Slug').fill('late-lamp');
  await page.getByLabel('SKU').first().fill('LATE-1');
  await page.getByLabel(/^Price/).first().fill('10');
  const create = await hold(page, 'CreateProduct');
  await page.getByRole('button', { name: 'Create the product' }).click();
  await create.answered;
  await page.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/$/);
  await create.release();
  await expect(page).toHaveURL(/\/$/);

  // Back to each page of the admin, with the answers of the store kept away: what was kept would show.
  await page.route('**/api/graphql', (route) =>
    /query (Admin|Category)/.test(route.request().postData()!) ? undefined : route.fallback(),
  );
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/products\/new$/);
  await expect(page.getByText('Loading…')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create the product' })).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/orders$/);
  await expect(page.getByRole('link', { name: /^To be shipped/ })).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(found).toHaveCount(0);

  // And with them, for the customer who signs in next. No document is loaded, so what was kept would still be there.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.getByRole('banner').getByRole('link', { name: 'Hino Store' }).click();
  await page.getByRole('banner').getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Create one' }).click();
  await page.getByLabel('Name').fill('Nettie Stevens');
  await page.getByLabel('Email').fill('nettie@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create the account' }).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Nettie Stevens' })).toBeVisible();
  await followLink(page, '/admin');
  await expect(page.getByRole('heading', { name: '403' })).toBeVisible();
  await expect(found).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
});

test('an admin whose session became a customer\'s, which no tab heard of: a refused form leaves nothing', async ({ browser }) => {
  const page = await openAsAdmin(browser);
  // A product of the seed, which has a supplier price: one that an earlier test made may be first in the whole list.
  await page.goto('/admin?text=linen');
  await page.getByRole('main').getByRole('rowheader').getByRole('link').first().click();
  const supplier = page.getByText(/^Supplier price/).first();
  await expect(supplier).toBeVisible();

  // Not by a sign-out, which would end the session that the other tests use.
  await page.context().clearCookies();
  const other = await openUnheard(page.context());
  await signUp(other, 'Lucy Wills', 'lucy@example.com');
  await page.getByRole('button', { name: 'Save the product' }).click();
  await expect(page.getByRole('heading', { name: '403' })).toBeVisible();
  await expect(supplier).toHaveCount(0);
  await expect(page.getByRole('banner').getByRole('link', { name: 'Lucy Wills' })).toBeVisible();
  await expect(page.getByText('Grace Admin')).toHaveCount(0);
  await expect(adminLink(page)).toHaveCount(0);
});

test('the stock is live as soon as a product is published', async ({ browser }) => {
  const page = await openAsAdmin(browser);
  // The seed has some.
  await page.goto('/admin?published=no');
  await page.getByRole('main').getByRole('rowheader').getByRole('link').first().click();
  await expect(page.getByText('Not published: only an admin sees it.')).toBeVisible();
  const events = page.waitForRequest((request) => !!request.postData()?.includes('subscription StockChanged'));
  await page.getByLabel('Published in the store').check();
  await page.getByRole('button', { name: 'Save the product' }).click();
  await said(page, 'The product was saved.');
  await events;

  const other = await open(page.context());
  await other.goto(page.url());
  const stock = page.getByRole('status').and(page.locator('output')).first();
  const before = Number(await stock.innerText());
  await other.getByRole('spinbutton', { name: /^Change the stock/ }).first().fill('7');
  await other.getByRole('button', { name: 'Change the stock' }).click();
  await said(other, 'The stock was changed.');
  await expect(stock).toHaveText(String(before + 7));
});

// The API still answers as for an admin: only what it says of the role is changed, so the store sees another one.
for (const [by, path] of [
  ['the query of a page', '/account'],
  // A refusal does not say who is here, so the header is asked for.
  ['the header', '/account/orders/none'],
] as const) {
  test(`an admin who loses the role sees none of the old lists, told by ${by}`, async ({ browser }) => {
    const page = await openAsAdmin(browser);
    await page.goto('/admin');
    const found = page.getByText(/^Products found: \d+\./);
    await expect(found).toBeVisible();

    await page.route('**/api/graphql', async (route) => {
      // The next list of the admin is never answered: only a kept one could show.
      if (route.request().postData()!.includes('query AdminProducts')) return;
      const response = await route.fetch();
      const body = (await response.text()).replaceAll('"role":"ADMIN"', '"role":"CUSTOMER"');
      await route.fulfill({ response, body });
    });
    await followLink(page, path);
    await expect(adminLink(page)).toHaveCount(0);

    const asked = page.waitForRequest((request) => !!request.postData()?.includes('query AdminProducts'));
    await followLink(page, '/admin');
    await asked;
    await expect(found).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });
}

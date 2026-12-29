// What a review of the store with React asked for, which `store-angular` does: the back/forward cache, a refused change
// of the admin, the live stock of a product that is published while it is edited, and a customer after an admin. Not
// among the specs of `store-react`, which it shares otherwise, because that store did not do all of it yet.
import { request, type Page } from '@playwright/test';
import { admin, expect, open, operations, PASSWORD, signIn, signUp, test } from '../store-react/page.js';

// Playwright turns the back/forward cache off.
test.use({ launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } });

const forbidden = (page: Page) => page.getByRole('heading', { name: '403' });
const banner = (page: Page) => page.getByRole('banner');

/** To a page of the app without loading a document, as a link of its own would. */
const inApp = (page: Page, path: string) =>
  page.evaluate((href) => {
    const link = Object.assign(document.createElement('a'), { href });
    document.querySelector('main')!.append(link);
    link.click();
    link.remove();
  }, path);

/** A session of the admin of its own, since a test may end it. */
async function signedInAdmin(page: Page) {
  await page.goto('/sign-in?next=%2Fadmin');
  await signIn(page, admin);
  await expect(page.getByText(/^Products found: \d+\./)).toBeVisible();
}

test('back to a document that the browser kept does not show what was signed out of', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await open(context);
  await signUp(page, 'Vera Rubin', 'vera@example.com');
  await page.goto('/account');
  await expect(page.getByRole('main')).toContainText('vera@example.com');
  await page.evaluate(() => Object.assign(window, { kept: true }));

  // Another document, in which the visitor signs out.
  await page.goto('/products');
  await banner(page).getByRole('button', { name: 'Sign out' }).click();
  await expect(banner(page).getByRole('link', { name: 'Sign in' })).toBeVisible();

  // Two steps: the sign-out went to the home page in the second document.
  await page.evaluate(() => history.go(-2));
  await expect(page).toHaveURL(/\/(sign-in\?next=%2Faccount|account)$/);
  // The same document as before, or the test says nothing.
  expect(await page.evaluate(() => 'kept' in window)).toBe(true);
  await expect(banner(page).getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByText('vera@example.com')).toHaveCount(0);
});

test('a change that is refused because another one is signed in by now takes the page of the admin away', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await open(context);
  await signedInAdmin(page);
  await inApp(page, '/admin/products/new');
  await page.getByLabel('Name', { exact: true }).fill('Not mine');
  await page.getByLabel('Slug').fill('not-mine');
  await page.getByLabel('SKU').first().fill('NOT-1');
  await page.getByLabel(/^Price/).first().fill('10');

  const other = await open(context);
  await other.goto('/');
  await banner(other).getByRole('button', { name: 'Sign out' }).click();
  await expect(banner(other).getByRole('link', { name: 'Sign in' })).toBeVisible();
  await signUp(other, 'Chien Wu', 'chien@example.com');

  await page.getByRole('button', { name: 'Create the product' }).click();
  await expect(forbidden(page)).toBeVisible();
  await expect(banner(page).getByRole('link', { name: 'Chien Wu' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
});

test('a customer who comes after an admin in the same document sees nothing of the admin', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await signedInAdmin(page);
  await inApp(page, '/admin/orders');
  await expect(page.getByRole('link', { name: /^To be shipped/ })).toBeVisible();
  await banner(page).getByRole('button', { name: 'Sign out' }).click();
  await expect(banner(page).getByRole('link', { name: 'Sign in' })).toBeVisible();
  await banner(page).getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Create one' }).click();
  await page.getByLabel('Name').fill('Maria Mayer');
  await page.getByLabel('Email').fill('maria@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create the account' }).click();
  await expect(banner(page).getByRole('link', { name: 'Maria Mayer' })).toBeVisible();

  for (const path of ['/admin', '/admin/orders', '/admin/products/new']) {
    await inApp(page, path);
    await expect(forbidden(page)).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
    await expect(page.getByText(/Products found|To be shipped/)).toHaveCount(0);
  }
});

test('the live stock of a product starts when it is published', async ({ browser, baseURL }) => {
  const api = await request.newContext({ baseURL: baseURL!, extraHTTPHeaders: { origin: baseURL! } });
  const send = async (query: string, variables: object = {}) => {
    const { data, errors } = await (await api.post('/api/graphql', { data: { query, variables } })).json();
    expect(errors).toBeUndefined();
    return data;
  };
  const page = await open(await browser.newContext());
  await signedInAdmin(page);
  await send('mutation ($email: String!, $password: String!) { signIn(email: $email, password: $password) { viewer { id } } }', {
    email: admin.email,
    password: PASSWORD,
  });
  await inApp(page, '/admin/products/new');
  await page.getByLabel('Name', { exact: true }).fill('Quiet stool');
  await page.getByLabel('Slug').fill('quiet-stool');
  await page.getByLabel('SKU').first().fill('STOOL-1');
  await page.getByLabel(/^Price/).first().fill('10');
  const asked = operations(page);
  await page.getByRole('button', { name: 'Create the product' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Quiet stool' })).toBeVisible();
  expect(asked).not.toContain('StockChanged');

  await page.getByLabel('Published in the store').check();
  await page.getByRole('button', { name: 'Save the product' }).click();
  await expect.poll(() => asked).toContain('StockChanged');

  const variant = await page.getByLabel('Change the stock of STOOL-1 by').getAttribute('name');
  // The subscription needs a moment to be there.
  await page.waitForTimeout(500);
  await send('mutation ($changes: [StockChange!]!) { changeStock(changes: $changes) { id stock } }', {
    changes: [{ variantId: variant!.slice('by:'.length), by: 7 }],
  });
  await expect(page.getByRole('row').filter({ hasText: 'STOOL-1' }).getByRole('status')).toHaveText('7');
  await api.dispose();
});

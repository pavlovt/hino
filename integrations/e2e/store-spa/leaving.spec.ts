// What is left of a visitor, and of an admin, in a store that fetches in the browser.
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { admin, expect, open, operations, PASSWORD, test } from '../store-react/page.js';

// Playwright starts Chromium without the cache that keeps a whole page for Back.
test.use({ launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } });

/** By a link, as inside the app: nothing is loaded anew, so what was kept is still there. */
const visit = (page: Page, path: string) =>
  page.evaluate((href) => {
    const link = Object.assign(document.createElement('a'), { href });
    document.querySelector('main')!.append(link);
    link.click();
    link.remove();
  }, path);

const signOut = async (page: Page) => {
  await page.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
};

// The store lets an address sign in, and a browser sign up, a few times a minute, and the other specs did both
// just before these tests. A refusal of the limit says when to try again.
async function send(page: Page, button: string, name: string) {
  await expect(async () => {
    await page.getByRole('main').getByRole('button', { name: button }).click();
    await expect(page.getByRole('banner').getByRole('link', { name })).toBeVisible({ timeout: 3000 });
  }).toPass({ intervals: [10_000], timeout: 90_000 });
}

async function signUp(page: Page, name: string, email: string) {
  await page.goto('/sign-up');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await send(page, 'Create the account', name);
}

test.beforeEach(() => test.setTimeout(200_000));

test('a page that Back restores shows nothing of who has signed out meanwhile', async ({ browser }) => {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    addEventListener('pageshow', (event) => {
      if (event.persisted) Object.assign(window, { restored: true });
    });
  });
  const page = await open(context);
  await signUp(page, 'Rosalind Franklin', 'rosalind@example.com');
  await page.goto('/account');
  await expect(page.getByRole('main')).toContainText('rosalind@example.com');

  // Another document, then the sign-out in another tab.
  await page.goto('about:blank');
  const other = await open(context);
  await other.goto('/');
  await signOut(other);

  await page.goBack({ waitUntil: 'commit' });
  const restored = await page.evaluate(() => 'restored' in window);
  test.skip(!restored, 'this browser keeps no page for Back');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount$/);
  await expect(page.getByText('rosalind@example.com')).toHaveCount(0);
  await expect(page.getByRole('banner').getByRole('link', { name: 'Rosalind Franklin' })).toHaveCount(0);
});

test('the server passes on what the session says of its cookie', async ({ browser, baseURL }) => {
  const context = await browser.newContext();
  const page = await open(context);
  await signUp(page, 'Barbara McClintock', 'barbara@example.com');
  const cookies = await context.cookies();
  await signOut(page);
  // A browser that still has the cookie of the ended session is told to drop it.
  await context.addCookies(cookies);
  const answer = await context.request.get(`${baseURL}/admin`, { maxRedirects: 0 });
  expect(answer.status()).toBe(303);
  expect(answer.headers()['set-cookie']).toMatch(/Max-Age=0/i);
});

test('the stock of a product is followed once it is published', async ({ browser }) => {
  const page = await open(await browser.newContext());
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(admin.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await send(page, 'Sign in', admin.name);
  await page.context().storageState({ path: join(test.info().project.outputDir, 'leaving-admin.json') });
  await page.goto('/admin/products/new');
  await page.getByLabel('Name', { exact: true }).fill('Quiet clock');
  await page.getByLabel('Slug').fill('quiet-clock');
  await page.getByLabel('SKU').first().fill('CLOCK-1');
  await page.getByLabel(/^Price/).first().fill('10');
  const asked = operations(page);
  await page.getByRole('button', { name: 'Create the product' }).click();
  await expect(page.getByText('Not published: only an admin sees it.')).toBeVisible();
  expect(asked).not.toContain('StockChanged');

  await page.getByLabel('Published in the store').check();
  await page.getByRole('button', { name: 'Save the product' }).click();
  await expect.poll(() => asked).toContain('StockChanged');
});

// It ends the session that the test above has kept.
test('an admin page goes when the store refuses a change, and the customer after gets 403', async ({ browser }) => {
  const kept = join(test.info().project.outputDir, 'leaving-admin.json');
  const page = await open(await browser.newContext({ storageState: kept }));
  await page.goto('/admin');
  const found = page.getByText(/^Products found: \d+\./);
  await expect(found).toBeVisible();
  await visit(page, '/admin/products/new');
  await page.getByLabel('Name', { exact: true }).fill('Refused lamp');
  await page.getByLabel('Slug').fill('refused-lamp');
  await page.getByLabel('SKU').first().fill('REFUSED-1');
  await page.getByLabel(/^Price/).first().fill('10');

  // In another tab a customer takes the admin's place.
  const other = await open(page.context());
  await other.goto('/');
  await signOut(other);
  await signUp(other, 'Cecilia Payne', 'cecilia@example.com');

  await page.getByRole('button', { name: 'Create the product' }).click();
  await expect(page.getByRole('heading', { name: '403' })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Cecilia Payne' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);

  // Inside the app, so that what the admin's page kept would show.
  await visit(page, '/admin');
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: '403' })).toBeVisible();
  await expect(found).toHaveCount(0);
});

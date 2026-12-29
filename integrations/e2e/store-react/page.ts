// What the specs share: people, a page that fails its test on any error, and what the page asked the store.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

// The accounts of the seed (store-api/src/seed.ts). The store lets an email sign in 5 times a minute, so each
// one is signed in as seldom as possible, and the session is kept.
export const PASSWORD = 'correct horse battery';
export const ada = { name: 'Ada Byron', email: 'ada@example.com' };
export const admin = { name: 'Grace Admin', email: 'admin@example.com' };

let errors: string[] = [];
export const test = base.extend<{ watched: void }>({
  watched: [
    async ({}, use) => {
      errors = [];
      await use();
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

/** A new page. The test fails when it logs an error or a warning. */
export async function open(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
  });
  return page;
}

/**
 * A page whose changes of the session no other tab hears of, as when it ends on the server or another app of the same
 * origin signs somebody in.
 */
export async function openUnheard(context: BrowserContext): Promise<Page> {
  const page = await open(context);
  await page.addInitScript(() => Reflect.deleteProperty(window, 'BroadcastChannel'));
  return page;
}

/** For a test that has the store fail: the browser logs such an answer itself. */
export function expectLogged(...parts: string[]) {
  expect(errors).toEqual(parts.map((part) => expect.stringContaining(part)));
  errors = [];
}

const sessionFile = (email: string) => join(test.info().project.outputDir, `sessions-${test.info().project.name}`, `${email}.json`);

/** Sends the form. The store takes 20 a minute from one address, which the tests together can pass: then it waits. */
async function enter(page: Page, name: string, button: string) {
  const entered = page.getByRole('banner').getByRole('link', { name });
  const wait = page.getByRole('main').getByText(/^Try again in \d+ seconds$/);
  const send = page.getByRole('main').getByRole('button', { name: button });
  await send.click();
  await expect(entered.or(wait)).toBeVisible();
  if (await wait.isVisible()) {
    const seconds = Number((await wait.innerText()).replace(/\D/g, ''));
    test.setTimeout(test.info().timeout + seconds * 1000);
    await page.waitForTimeout(seconds * 1000);
    await send.click();
  }
  await expect(entered).toBeVisible();
}

/** Fills the sign-in form that is open. */
export async function signIn(page: Page, { name, email } = ada, password = PASSWORD) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await enter(page, name, 'Sign in');
}

async function openAs(browser: Browser, who: typeof ada): Promise<Page> {
  const file = sessionFile(who.email);
  if (existsSync(file)) return open(await browser.newContext({ storageState: file }));
  const page = await open(await browser.newContext());
  await page.goto('/sign-in');
  await signIn(page, who);
  await page.context().storageState({ path: file });
  return page;
}

/** A page of Ada, who is signed in. A test that signs out ends the kept session: it makes one of its own. */
export const openAsAda = (browser: Browser) => openAs(browser, ada);
/** The same for the admin. */
export const openAsAdmin = (browser: Browser) => openAs(browser, admin);

/** Makes a new customer, who is signed in then. For a test that ends the session, or looks at a cart of its own. */
export async function signUp(page: Page, name: string, email: string) {
  await page.goto('/sign-up');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await enter(page, name, 'Create the account');
}

/** Keeps the first answer of a mutation back. `answered` ends when the store has given it, `release()` lets the page have it. */
export async function hold(page: Page, operation: string) {
  const answered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const arrived = Promise.withResolvers<void>();
  let held = false;
  await page.route('**/api/graphql', async (route) => {
    if (held || !route.request().postData()!.includes(`mutation ${operation}`)) return route.fallback();
    held = true;
    const response = await route.fetch();
    answered.resolve();
    await released.promise;
    await route.fulfill({ response });
    arrived.resolve();
  });
  return {
    answered: answered.promise,
    async release() {
      released.resolve();
      await arrived.promise;
      // The page needs a moment to do what it does with it.
      await page.waitForTimeout(500);
    },
  };
}

/** The names of the operations that the page sends from now on, in order. */
export function operations(page: Page): string[] {
  const names: string[] = [];
  page.on('request', (request) => {
    if (!request.url().endsWith('/api/graphql')) return;
    names.push(/(?:query|mutation|subscription) (\w+)/.exec(request.postDataJSON().query)![1]!);
  });
  return names;
}

export const cartLink = (page: Page) => page.getByRole('banner').getByRole('link', { name: /^Cart \(\d+\)$/ });

/** Fills the checkout that is open, with a payment that is paid a moment after the order. */
export async function fillCheckout(page: Page) {
  await page.getByLabel('Street and number').fill('Vitosha 1');
  await page.getByLabel('Postcode').fill('1000');
  await page.getByLabel('City').fill('Sofia');
  await page.getByLabel('Country, two letters').fill('BG');
  await page.getByLabel('Payment token').fill('pays');
}

/** Adds one of a variant of the linen shirt to the cart. */
export async function addShirt(page: Page, variant: RegExp) {
  await page.goto('/products/linen-shirt');
  await page.getByRole('radio', { name: variant }).check();
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'It is in your cart' })).toBeVisible();
}

export { expect };

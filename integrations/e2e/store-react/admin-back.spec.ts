// Back to a page of the admin that the browser has kept: see ../back.ts.
import { goBack, needsBackCache, noteRestored, withBackCache } from '../back.js';
import { expect, open, openAsAda, signIn, admin, test } from './page.js';

test.use(withBackCache);

test('Back after a sign-out does not show the order that an admin had open', async ({ browser }) => {
  needsBackCache();
  // Any order, by its address: the customer's own list has it.
  const ada = await openAsAda(browser);
  await ada.goto('/account');
  const order = ada.getByRole('main').getByRole('row').getByRole('link').first();
  const id = (await order.getAttribute('href'))!.split('/').at(-1)!;

  const page = await open(await browser.newContext());
  await noteRestored(page);
  // The document is the one of the sign-in, which the server lets the browser keep.
  await page.goto(`/sign-in?next=/admin/orders/${id}`);
  await signIn(page, admin);
  await expect(page.getByRole('main')).toContainText('(ada@example.com)');

  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  expect(await goBack(page)).toBe(`/admin/orders/${id}`);
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fadmin%2Forders%2F/);
  await expect(page.getByText(/ada@example\.com|Grace Admin/)).toHaveCount(0);
});

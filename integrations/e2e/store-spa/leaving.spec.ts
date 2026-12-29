// What the server of a store that fetches in the browser does with the session's cookie.
import { expect, open, signUp, test } from '../store-react/page.js';

test('the server passes on what the session says of its cookie', async ({ browser, baseURL }) => {
  const context = await browser.newContext();
  const page = await open(context);
  await signUp(page, 'Barbara McClintock', 'barbara@example.com');
  const cookies = await context.cookies();
  await page.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  // A browser that still has the cookie of the ended session is told to drop it.
  await context.addCookies(cookies);
  const answer = await context.request.get(`${baseURL}/admin`, { maxRedirects: 0 });
  expect(answer.status()).toBe(303);
  expect(answer.headers()['set-cookie']).toMatch(/Max-Age=0/i);
});

// The browser's back/forward cache: a page that was left is kept whole, in memory, and Back shows it without a request.
// Playwright turns it off, and its headless shell keeps no page, so a test of it needs a browser that is installed.
import { type Page, test } from '@playwright/test'

/** For `test.use()` at the top of a file. */
export const withBackCache = { launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } }

/** Before the first page: notes whether a page came out of the cache. */
export const noteRestored = (page: Page) =>
  page.addInitScript(() => {
    addEventListener('pageshow', (event) => {
      if (event.persisted) sessionStorage.setItem('restored', location.pathname)
    })
  })

/** Goes back so many pages, as the button of the browser does. Gives the path of the page if it came out of the cache. */
export async function goBack(page: Page, pages = 1): Promise<string | null> {
  await page.evaluate((pages) => {
    sessionStorage.removeItem('restored')
    // After the call has ended: the page is frozen then.
    setTimeout(() => history.go(-pages))
  }, pages)
  await page.waitForTimeout(1500)
  return page.evaluate(() => sessionStorage.getItem('restored'))
}

/** Without a browser that keeps pages there is nothing to test. */
export const needsBackCache = () =>
  test.skip(!process.env.BROWSER_CHANNEL, 'needs a browser that is installed: set BROWSER_CHANNEL')

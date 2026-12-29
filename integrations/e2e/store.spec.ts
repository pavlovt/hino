import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test'

// The accounts of the seed (store-api/src/seed.ts). The store lets an email sign in 5 times a minute,
// so each one is signed in as seldom as possible, and the session is kept.
const accounts = {
  customer: { name: 'Ada Byron', email: 'ada@example.com' },
  admin: { name: 'Grace Admin', email: 'admin@example.com' },
}
type Who = keyof typeof accounts

let errors: string[] = []
test.beforeEach(() => {
  errors = []
})
test.afterEach(() => {
  expect(errors).toEqual([])
})

/** The shop with React has no admin and renders in the browser only (M52): these tests are skipped for it. */
const notInReactYet = (why: string) => test.skip(test.info().project.name === 'store-react', why)

/** A page in a context of its own. The test fails when a page logs an error. */
async function open(context: BrowserContext): Promise<Page> {
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  return page
}

const sessionFile = (who: Who) => join(test.info().project.outputDir, 'sessions', `${who}.json`)

/** Fills the sign-in form that is open, and keeps the session for the tests after this one. */
async function signIn(page: Page, who: Who) {
  await page.getByLabel('Email').fill(accounts[who].email)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('main').getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('banner').getByRole('link', { name: accounts[who].name })).toBeVisible()
  await page.context().storageState({ path: sessionFile(who) })
}

/** A page of somebody who is signed in. */
async function signedIn(browser: Browser, who: Who): Promise<Page> {
  if (existsSync(sessionFile(who))) {
    return open(await browser.newContext({ storageState: sessionFile(who) }))
  }
  const page = await open(await browser.newContext())
  await page.goto('/sign-in')
  await signIn(page, who)
  return page
}

const cartLink = (page: Page) => page.getByRole('banner').getByRole('link', { name: /^Cart \(\d+\)$/ })

/** Adds one of a variant of the linen shirt to the cart. */
async function addShirt(page: Page, variant: RegExp) {
  await page.goto('/products/linen-shirt')
  await page.getByRole('radio', { name: variant }).check()
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'It is in your cart' })).toBeVisible()
}

async function fillAddress(page: Page) {
  await page.getByLabel('Name').fill('Ada Byron')
  await page.getByLabel('Street and number').fill('Vitosha 1')
  await page.getByLabel('Postcode').fill('1000')
  await page.getByLabel('City').fill('Sofia')
  await page.getByLabel('Country, two letters').fill('BG')
}

async function orderAndPay(page: Page, token: string) {
  await fillAddress(page)
  await page.getByLabel('Payment token').fill(token)
  await page.getByRole('button', { name: /^Order and pay/ }).click()
  await expect(page).toHaveURL(/\/account\/orders\/[^/?]+$/)
  await expect(page.getByRole('heading', { name: /^Order \w+/ })).toBeVisible()
}

/** The state of an order, as its page shows it. A payment has a comma and an amount after the word. */
const stateIs = (page: Page, state: string) =>
  page.getByRole('definition').filter({ hasText: new RegExp(`^${state}$`) })

test('a customer finds a product, buys it, and finds the order in the account', async ({ browser }) => {
  const page = await open(await browser.newContext())
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await page.getByLabel('Search the store').fill('linen shirt')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Search for "linen shirt"' })).toBeVisible()
  await page.getByRole('main').getByRole('link', { name: 'Linen shirt', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Linen shirt' })).toBeVisible()

  await expect(cartLink(page)).toHaveText('Cart (0)')
  await page.getByRole('radio', { name: /Size: M, Colour: Green/ }).check()
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await expect(cartLink(page)).toHaveText('Cart (1)')

  await cartLink(page).click()
  await page.getByRole('link', { name: 'Go to checkout' }).click()
  // A guest is sent to sign in, and from there back to the checkout.
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fcheckout$/)
  await signIn(page, 'customer')
  await expect(page).toHaveURL(/\/checkout$/)
  await expect(page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible()
  await expect(page.getByRole('main')).toContainText('Linen shirt')

  await orderAndPay(page, 'pays')
  // The faked payment arrives a moment later, and the page asks again until it has.
  await expect(stateIs(page, 'Paid')).toBeVisible({ timeout: 15_000 })
  await expect(cartLink(page)).toHaveText('Cart (0)')

  const number = (await page.getByRole('heading', { name: /^Order \w+/ }).innerText()).trim()
  await page.getByRole('link', { name: 'Back to your account' }).click()
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: new RegExp(`^${number} of`) }) })
  await expect(row).toContainText('Linen shirt')
  await expect(row).toContainText('Paid')
})

test('a payment fails, and the order is paid again', async ({ browser }) => {
  const page = await signedIn(browser, 'customer')
  await addShirt(page, /Size: L, Colour: Green/)
  await page.goto('/checkout')
  await page.waitForLoadState('networkidle')
  await orderAndPay(page, 'fails')
  await expect(stateIs(page, 'Failed, .+')).toBeVisible({ timeout: 15_000 })
  await expect(stateIs(page, 'Waiting for payment')).toBeVisible()

  // A token that is refused at once: the page says why.
  await page.getByLabel('Payment token').fill('refused')
  await page.getByRole('button', { name: 'Pay again' }).click()
  await expect(page.getByRole('alert')).toContainText('The payment was refused')

  await page.getByLabel('Payment token').fill('pays')
  await page.getByRole('button', { name: 'Pay again' }).click()
  await expect(stateIs(page, 'Paid')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Pay again' })).toHaveCount(0)
})

test('a voucher changes the total, and a wrong code is refused', async ({ browser }) => {
  const page = await open(await browser.newContext())
  await addShirt(page, /Size: M, Colour: Red/)
  await page.goto('/cart')
  await page.waitForLoadState('networkidle')
  // The last amount of the list of totals. Without its sign and separators it is in cents.
  const total = page.getByRole('definition').last()
  const cents = async () => Number((await total.innerText()).replace(/\D/g, ''))
  const before = await cents()

  await page.getByLabel('Voucher code').fill('NOPE')
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(await cents()).toBe(before)

  // Ten percent.
  await page.getByLabel('Voucher code').fill('SPRING')
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByRole('listitem').filter({ hasText: 'Voucher SPRING' })).toBeVisible()
  await expect.poll(cents).toBe(before - Math.round(before / 10))
  await expect(page.getByRole('alert')).toHaveCount(0)

  await page.getByRole('button', { name: 'Remove the voucher' }).click()
  await expect.poll(cents).toBe(before)
})

test('a customer may not open the admin pages', async ({ browser }) => {
  notInReactYet('no admin pages yet (M52, step 3b)')
  const page = await signedIn(browser, 'customer')
  const response = await page.goto('/admin')
  expect(response?.status()).toBe(403)
  await expect(page.getByRole('heading', { name: '403' })).toBeVisible()
})

test('the admin changes the stock, and the shop shows it', async ({ browser }) => {
  notInReactYet('no admin pages yet (M52, step 3b)')
  // In the seed, every variant of this lamp is sold out.
  const shop = await open(await browser.newContext())
  await shop.goto('/products/leather-lamp')
  await expect(shop.getByText('This product is sold out.')).toBeVisible()
  await expect(shop.getByRole('radio', { name: /Colour: Blue.*Sold out/ })).toBeDisabled()

  const admin = await signedIn(browser, 'admin')
  await admin.goto('/admin')
  await admin.waitForLoadState('networkidle')
  await admin.getByLabel('Name or SKU').fill('leather lamp')
  await admin.getByRole('button', { name: 'Filter' }).click()
  await expect(admin.getByText('Products found: 1.')).toBeVisible()
  // The first variant of the product is the blue one.
  await admin.getByRole('spinbutton', { name: /^Change the stock of .+ by$/ }).first().fill('3')
  await admin.getByRole('button', { name: 'Change the stock' }).click()
  await expect(admin.getByRole('status').filter({ hasText: 'The stock was changed.' })).toBeVisible()

  await shop.reload()
  await expect(shop.getByRole('radio', { name: /Colour: Blue.*Only 3 left/ })).toBeEnabled()
  await expect(shop.getByRole('button', { name: 'Add to cart' })).toBeVisible()
  await expect(shop.getByText('This product is sold out.')).toHaveCount(0)
})

test('without JavaScript: the catalogue, a product, the cart and the checkout are plain forms', async ({
  browser,
}) => {
  notInReactYet('the app is rendered in the browser')
  const page = await open(await browser.newContext({ javaScriptEnabled: false }))
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Categories' }).getByRole('link', { name: 'Clothes' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Clothes' })).toBeVisible()
  await page.getByLabel('Search the store').fill('linen shirt')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('main').getByRole('link', { name: 'Linen shirt', exact: true }).click()

  await page.getByRole('radio', { name: /Size: S, Colour: Red/ }).check()
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await expect(cartLink(page)).toHaveText('Cart (1)')

  await cartLink(page).click()
  await page.getByRole('spinbutton', { name: /^Quantity of Linen shirt/ }).fill('2')
  await page.getByRole('button', { name: 'Update cart' }).click()
  await expect(cartLink(page)).toHaveText('Cart (2)')
  await expect(page.getByRole('spinbutton', { name: /^Quantity of Linen shirt/ })).toHaveValue('2')

  await page.getByRole('link', { name: 'Go to checkout' }).click()
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fcheckout$/)
  await signIn(page, 'customer')
  await expect(page).toHaveURL(/\/checkout$/)
  await expect(page.getByRole('main')).toContainText('Linen shirt')
  await orderAndPay(page, 'pays')

  // Nothing asks again without JavaScript: the link loads the page anew.
  await expect(async () => {
    await page.reload()
    await expect(stateIs(page, 'Paid')).toBeVisible({ timeout: 500 })
  }).toPass({ timeout: 15_000 })
})

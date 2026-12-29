// What becomes old together. Each resource names its groups where it is made, so nothing here or in the actions lists
// them. Nothing checks that a resource named them all: what is forgotten shows an old answer, and no error.
import { resourceGroup } from '@re-runes/angular/reactivity';

/**
 * What belongs to one visitor, for `clear()` at a sign-in and a sign-out. The session is a cookie that the page cannot
 * read, so no key has the user in it. All that an admin reads is in it.
 */
export const visitor = resourceGroup('visitor');

/**
 * What shows a product: the home page and the lists by category, a product with its reviews, what the search suggests,
 * and the products of the admin. An order, a review and an admin change it. The cart is not in it: it asks again each
 * time it is opened. Nor is the header, of which no mutation of a product changes anything: there is none for the
 * categories, and the number of things in the cart stays.
 */
export const products = resourceGroup('products');

/** The lists of orders, of the account and of the admin. The page of one order asks again each time it is opened. */
export const orderLists = resourceGroup('orderLists');

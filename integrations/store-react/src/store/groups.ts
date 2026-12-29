// What becomes old together. Each resource names its groups where it is made, so nothing here or in `actions.ts` lists
// them. Nothing checks that a resource named them all: what is forgotten shows an old answer, and no error.
import { resourceGroup } from '@re-runes/react/reactivity';

/**
 * What belongs to one visitor, for `clear()` at a sign-in and a sign-out. The session is a cookie that the page cannot
 * read, so no key has the user in it.
 */
export const visitor = resourceGroup('visitor');

/** What shows the stock, the rating or `viewerCanReview` of a product: the cards of every list have them too. */
export const products = resourceGroup('products');

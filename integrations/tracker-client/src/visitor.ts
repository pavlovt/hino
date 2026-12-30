// What belongs to the person who is here, for `clear()` at a sign-in and a sign-out.
import { resourceGroup } from '@re-runes/core/runes/reactivity';

/**
 * Its one member is the answer about who is here (session.rune.ts). All other answers are kept by person, and asked for
 * only once that one is known, so to forget it is to show nothing of anybody.
 *
 * With `tabs`, the other tabs forget it too, and so does a page that Back shows as the browser kept it.
 */
export const visitor = resourceGroup('visitor', { tabs: 'hino-tracker/visitor' });

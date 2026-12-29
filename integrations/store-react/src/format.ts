// How the shop writes dates, stars, states and the options of a variant. From Hino's store.
import type { Order } from 'store-documents/orders';

export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));

/** With the time of day, for an order. */
export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(iso));

export const formatRating = (rating: number) => `${Number(rating.toFixed(1))} of 5 stars`;

/** "Size: M, Colour: Blue". Empty for a product with one variant only. */
export const formatOptions = (options: readonly { name: string; value: string }[]) =>
  options.map(({ name, value }) => `${name}: ${value}`).join(', ');

export const stateNames: Record<Order['status'], string> = {
  PENDING: 'Waiting for payment',
  PAID: 'Paid',
  SHIPPED: 'Shipped',
  CANCELLED: 'Cancelled',
};

export const paymentNames: Record<NonNullable<Order['payment']>['status'], string> = {
  OPEN: 'Being processed',
  SUCCEEDED: 'Paid',
  FAILED: 'Failed',
};

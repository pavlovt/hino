// The states of an order and of a payment, in words.
import type { OrderStatus, PaymentStatus } from '#lib/graphql-schema.ts'

export const stateNames = {
  PENDING: 'Waiting for payment',
  PAID: 'Paid',
  SHIPPED: 'Shipped',
  CANCELLED: 'Cancelled',
} as const satisfies Record<OrderStatus, string>

export const paymentNames = {
  OPEN: 'Being processed',
  SUCCEEDED: 'Paid',
  FAILED: 'Failed',
} as const satisfies Record<PaymentStatus, string>

export const orderStates = ['PENDING', 'PAID', 'SHIPPED', 'CANCELLED'] as const satisfies readonly OrderStatus[]

/** The states that an address asks for: `?status=PAID&status=SHIPPED`. */
export function chosenStates(url: URL) {
  const asked = url.searchParams.getAll('status')
  return orderStates.filter((state) => asked.includes(state))
}

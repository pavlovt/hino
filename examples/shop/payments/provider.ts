export interface PaymentRequest {
  /** Our own id. Give it to the provider as its idempotency key. */
  id: string
  amount: number
  currency: string
}

/** The company that takes the money. Write a class for yours, with its SDK, and name it in adapters.ts. */
export abstract class PaymentProvider {
  /** Returns the address of the page where the customer pays. The same `id` twice is one payment. */
  abstract start(payment: PaymentRequest): Promise<{ url: string }>
  /**
   * Ends a payment that nobody finished, and says what became of it. After `failed` it can never be
   * paid, also when `start()` never reached the provider. When that is not sure, throw: it is asked again.
   */
  abstract end(payment: PaymentRequest): Promise<'succeeded' | 'failed'>
}

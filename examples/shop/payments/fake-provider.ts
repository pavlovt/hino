import { createHmac, randomUUID } from 'node:crypto'
import { Injectable, inject, Logger } from 'hinojs'
import { Env } from '../config.js'
import { PaymentProvider, type PaymentRequest } from './provider.js'

/** Signs a webhook as the provider does, by Standard Webhooks. The tests use it too. */
export function signedWebhook(secret: string, event: object, id = `msg_${randomUUID()}`) {
  const body = JSON.stringify(event)
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64'))
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64')
  return {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': timestamp,
      'webhook-signature': `v1,${signature}`,
    },
  }
}

/** For development: every customer pays, one second later. adapters.ts refuses it in production. */
@Injectable()
export class FakePayments extends PaymentProvider {
  private env = inject(Env)
  private log = inject(Logger)

  async start({ id, amount, currency }: PaymentRequest) {
    const event = { type: 'payment.succeeded', data: { paymentId: id, amount, currency } }
    setTimeout(() => {
      fetch(
        `http://127.0.0.1:${this.env.PORT}/webhooks/payments`,
        signedWebhook(this.env.PAYMENT_WEBHOOK_SECRET, event),
      ).catch((error: unknown) => this.log.warn('The fake payment did not arrive', { error }))
    }, 1000).unref()
    return { url: `https://payments.example/pay/${id}` }
  }

  /** One that is still open after an hour was started by a process that is gone. */
  async end() {
    return 'failed' as const
  }
}

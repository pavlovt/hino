import { Injectable, inject, Logger } from 'hinojs'
import { Mailer, type MailTransport } from 'hinojs/mail'
import { CURRENCY } from './config.js'
import type { Order } from './orders.js'

export const SENDER = { name: 'The store', address: 'store@example.com' }

/** Prints a mail and sends nothing: this store is an example. */
export const printedMail: MailTransport = {
  async send({ to, subject, text }) {
    console.log(`--- A mail to ${JSON.stringify(to)}: ${subject}\n${text}\n---`)
    return undefined
  },
}

@Injectable()
export class OrderMails {
  private mailer = inject(Mailer)
  private log = inject(Logger)

  /** A mail that fails is only logged: the order is there. */
  async placed({ id, customer, items, total }: Order) {
    const money = (cents: number) => `${(cents / 100).toFixed(2)} ${CURRENCY}`
    const lines = items.map(({ name, quantity, total }) => `${quantity} x ${name}: ${money(total)}`)
    try {
      await this.mailer.send({
        to: customer.email,
        subject: 'Your order',
        text: [`Thank you, ${customer.name}.`, ...lines, `Total: ${money(total)}`, `Order ${id}`].join('\n'),
      })
    } catch (error) {
      this.log.error('The mail for an order was not sent', { error, orderId: id })
    }
  }
}

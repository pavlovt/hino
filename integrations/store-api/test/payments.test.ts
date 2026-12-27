import { createService } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { Env } from '../src/config.js'
import { FakePayments, type Outcome, PaymentRefused } from '../src/payments.js'

const provider = (PAYMENT_DELAY: number) =>
  createService(FakePayments, { overrides: [{ provide: Env, useValue: { PAYMENT_DELAY } }] })

test('the token says how a faked payment ends, a moment later', async () => {
  const payments = provider(5)
  const outcome = (token: string) =>
    new Promise<Outcome>((resolve, reject) => {
      payments.start({ id: '1' }, token, async (how) => resolve(how)).catch(reject)
    })
  expect(await outcome('pays')).toBe('SUCCEEDED')
  expect(await outcome('fails')).toBe('FAILED')
  await expect(outcome('refused')).rejects.toBeInstanceOf(PaymentRefused)
})

test('nothing is told after the shutdown', async () => {
  const payments = provider(5)
  let told = 0
  await payments.start({ id: '1' }, 'pays', async () => void told++)
  await payments.onApplicationShutdown()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(told).toBe(0)
})

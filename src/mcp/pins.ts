import { AsyncLocalStorage } from 'node:async_hooks'
import { gate, type Pin, pinRequest, readPinsWith } from '../http/pinned.js'

/**
 * The route of the call that runs here. Middleware may send another request to the app in the
 * place of the one it got, as `methodOverride()` of Hono does: only the async context goes along.
 */
const pins = new AsyncLocalStorage<Pin>()

export async function sendPinned(pin: Pin, env: unknown): Promise<Response> {
  readPinsWith(() => pins.getStore())
  gate(pin.app)
  pinRequest(pin)
  return await pins.run(pin, () => pin.app.fetch(pin.request, env))
}

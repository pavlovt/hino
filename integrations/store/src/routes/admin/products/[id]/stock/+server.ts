// The stock of a product while its page is open: the subscription, passed on to an `EventSource` of the
// page. The browser sends no query, and the session is the one of the visitor.
import { error } from '@sveltejs/kit'
import { refused } from '#lib/gql.ts'
import { adminProduct, stockChanged } from '#lib/operations/index.ts'
import type { RequestHandler } from './$types'

type Answer = ReturnType<typeof stockChanged> extends AsyncIterable<infer One> ? One : never
/** The data of one event. */
export type StockEvent = NonNullable<Answer['stockChanged']>

/** A refusal is a status, and an `EventSource` does not try again after one. */
function asStatus(thrown: unknown): never {
  const { status, refusal } = refused(thrown)
  error(status, refusal.message)
}

export const GET: RequestHandler = async ({ fetch, params }) => {
  // The stock is for everybody, but this address is one of the admin: `admin` refuses who is none.
  await adminProduct({ fetch }).catch(asStatus)

  const abort = new AbortController()
  const events = stockChanged({ fetch, signal: abort.signal }, { productId: params.id })[Symbol.asyncIterator]()
  // The first event comes at once.
  let next = await events.next().catch(asStatus)
  if (next.done) return new Response(null, { status: 204 })

  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (next.done) return controller.close()
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(next.value.stockChanged)}\n\n`))
        next = await events.next()
      } catch {
        // After `cancel` there is nothing to close.
        if (!abort.signal.aborted) controller.close()
      }
    },
    cancel: () => abort.abort(),
  })
  return new Response(body, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'private, no-store' },
  })
}

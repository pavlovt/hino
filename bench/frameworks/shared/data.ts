// What the routes without a database answer. It is made once, when the process starts.

export const TEXT = 'Hello, world'
export const HELLO = { message: 'Hello, world' }

export interface Row {
  id: number
  sku: string
  name: string
  price: number
  active: boolean
  createdAt: string
}

const row = (id: number): Row => ({
  id,
  sku: `sku-${id}`,
  name: `Product ${id}`,
  price: 100 + ((id * 7919) % 9900),
  active: id % 3 !== 0,
  createdAt: new Date(Date.UTC(2025, 0, 1) + id * 3_600_000).toISOString(),
})

/** The list of `GET /rows`. */
export const ROWS = Array.from({ length: 1000 }, (_, index) => row(index + 1))

export const EXPORT_TYPE = 'application/x-ndjson'
const CHUNKS = Array.from({ length: 100 }, (_, chunk) =>
  Buffer.from(
    Array.from({ length: 100 }, (_, index) => `${JSON.stringify(row(chunk * 100 + index + 1))}\n`).join(''),
  ),
)

/**
 * `GET /export`: 10,000 rows, a line each, about a megabyte in a hundred pieces. They come one after
 * another, as from a database cursor, and each variant sends them as its documentation says.
 */
export async function* exportRows(): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  yield* CHUNKS
}

/**
 * The 200 routes: 40 resources with five each. A variant registers them after all its other routes, in
 * this order, and `GET /r40/:id` is the last one of the application.
 */
export const RESOURCES = Array.from({ length: 40 }, (_, index) => `r${index + 1}`)
export const RESOURCE_ROUTES = [
  { method: 'GET', path: '' },
  { method: 'POST', path: '' },
  { method: 'PUT', path: ':id' },
  { method: 'DELETE', path: ':id' },
  { method: 'GET', path: ':id' },
] as const
/** What each of the 200 answers. `id` only where the path has one. */
export const resourceAnswer = (resource: string, id?: string) => ({ resource, ...(id && { id }) })

/** How many middleware `GET /layers` has. Each adds one to a number in the state of the request. */
export const LAYERS = 5

/** `GET /failure` throws this. Its text is for nobody outside. */
export const failure = () => new Error('internal: the text of an unknown error')

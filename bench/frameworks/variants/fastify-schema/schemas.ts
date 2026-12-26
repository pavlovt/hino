// The rules of shared/schemas.ts as JSON Schema, and what each route answers. A field that is not in the
// schema of an answer is not sent.
const text = { type: 'string' }
const whole = { type: 'integer' }
const id = { type: 'integer', minimum: 1, maximum: 2_147_483_647 }
const time = { type: 'string', format: 'date-time' }
const date = { type: 'string', format: 'date' }

const object = (properties: Record<string, object>, optional: string[] = []) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties).filter((name) => !optional.includes(name)),
  properties,
})
const list = (items: object, more: object = {}) => ({ type: 'array', items, ...more })

const byId = object({ id })
const order = { id: whole, customerId: whole, status: text, total: whole, createdAt: time }
const resource = object({ resource: text, id: text }, ['id'])
const line = { productId: whole, quantity: whole, price: whole }

export const answers = {
  json: { response: { 200: object({ message: text }) } },
  hello: { response: { 200: object({ message: text }) } },
  layers: { response: { 200: object({ layers: whole }) } },
  resource: { response: { 200: resource, 201: resource } },
  file: { response: { 201: object({ name: text, size: whole, crc32: whole }) } },
  rows: {
    response: {
      200: list(
        object({
          id: whole,
          sku: text,
          name: text,
          price: whole,
          active: { type: 'boolean' },
          createdAt: text,
        }),
      ),
    },
  },
}
export const showMe = { response: { 200: object({ id: whole }) } }

const searched = {
  q: { type: 'string', minLength: 1, maxLength: 100 },
  limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  sort: { type: 'string', enum: ['name', 'price'], default: 'name' },
  active: { type: 'boolean' },
}
export const search = {
  querystring: object(searched, ['limit', 'sort', 'active']),
  response: { 200: object({ ...searched }, ['active']) },
}

const item = {
  name: { type: 'string', minLength: 1, maxLength: 100 },
  price: { type: 'integer', minimum: 0 },
  tags: list(text, { maxItems: 10, default: [] }),
}
export const createItem = {
  body: object(item, ['tags']),
  response: { 201: object({ id: whole, name: text, price: whole, tags: list(text) }) },
}

export const importLines = {
  body: object({
    lines: list(
      object({
        sku: { type: 'string', minLength: 1, maxLength: 40 },
        name: { type: 'string', maxLength: 100 },
        quantity: { type: 'integer', minimum: 1 },
        price: { type: 'integer', minimum: 0 },
      }),
      { minItems: 1 },
    ),
  }),
  response: { 201: object({ count: whole, total: whole }) },
}

export const showProduct = {
  params: byId,
  response: { 200: object({ id: whole, sku: text, name: text, price: whole }) },
}
export const listOrders = {
  querystring: object(
    {
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      cursor: id,
      status: { type: 'string', enum: ['placed', 'confirmed', 'shipped', 'cancelled'] },
      since: date,
      until: date,
    },
    ['limit', 'cursor', 'status', 'since', 'until'],
  ),
  response: { 200: object({ items: list(object(order)), nextCursor: { type: ['string', 'null'] } }) },
}
export const showOrder = {
  params: byId,
  response: {
    200: object({
      ...order,
      customer: object({ name: text, email: text }),
      lines: list(object({ ...line, product: object({ sku: text, name: text }) })),
    }),
  },
}
export const placeOrder = {
  body: object({
    lines: list(object({ productId: id, quantity: { type: 'integer', minimum: 1, maximum: 1000 } }), {
      minItems: 1,
      maxItems: 50,
    }),
  }),
  response: { 201: object(order) },
}
export const openBasket = {
  body: object({ total: { type: 'integer', minimum: 0 } }),
  response: { 201: object(order) },
}
const orders = list(object(order))
export const overview = {
  response: {
    200: object({
      account: object({ id: whole, name: text, email: text }),
      shipped: orders,
      confirmed: orders,
      cancelled: orders,
      lines: list(object(line)),
    }),
  },
}

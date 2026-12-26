Products of a slow database, with a cache in front of it.

`Product` is `{ id: number, name: string, category: string, price: number }`, and `deps` is the database:

- `find(id: number): Promise<Product | null>`
- `inCategory(category: string): Promise<Product[]>`
- `save(product: Product): Promise<void>`, for a product that is there already

The routes:

- `GET /products/:id` answers a product, or `404`.
- `GET /products?category=tea` answers the products of a category; `category` is required.
- `PUT /products/:id` takes `{ name, category, price }`, saves the product and answers `204`, or `404` when there is none.

What is read is kept for 60 seconds:

- One read of the database serves all requests for the same thing in that time, also those that come while it is still loading.
- That a product does not exist is remembered as well.
- When a read fails, the answer is a `500`, nothing is remembered, and the next request reads again.
- Once a `PUT` is answered, every answer has the new values: that of the product and those of all categories, of which it may have changed two. The other single products stay in the cache.

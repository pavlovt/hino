The API of a catalogue, with its description as an OpenAPI 3.1 document.

- `GET /products` answers the products, `[{ id: 1, name: 'tea', price: 4 }]` at the start. `?max=` is a number, the highest price to answer, and may be left out.
- `GET /products/:id` answers one product, or `404`.
- `POST /products` takes `{ name, price }`, a text that is not empty and a number above 0, and answers `201` with the product. The caller needs `Authorization: Bearer staff`, else `401`.
- `GET /products/internal/count` answers `{ count }`, for everybody.

`GET /openapi.json` answers the document, for everybody, made from the same schemas that check the requests:

- Its title is `Catalogue`, its version `2.1.0`.
- The product is described once, under the name `Product` in `components.schemas`, and the operations refer to it.
- `GET /products/{id}` has the summary `One product` and lists the `404`.
- `POST /products` asks for a security scheme `bearer` (`http`, `bearer`), and lists the `401`. The routes for everybody ask for none.
- The route with the count is not in the document.

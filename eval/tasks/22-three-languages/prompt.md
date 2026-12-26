A shop that answers in the language of the caller, as the header `Accept-Language` has it: English (`en`), German (`de`) or Bulgarian (`bg`). `de-AT` is German. A language that the shop does not have, or no header, is English; the caller's order of preference counts.

|            | `en`                         | `de`                           | `bg`                           |
| ---------- | ---------------------------- | ------------------------------ | ------------------------------ |
| greeting   | `Hello, {name}!`             | `Hallo, {name}!`               | `Здравей, {name}!`             |
| cart, one  | `{count} item in your cart`  | `{count} Artikel im Warenkorb` | `{count} продукт в количката`  |
| cart, else | `{count} items in your cart` | `{count} Artikel im Warenkorb` | `{count} продукта в количката` |
| short name | `The name is too short`      | `Der Name ist zu kurz`         | `Името е твърде кратко`        |
| taken name | `That name is taken`         | `Dieser Name ist vergeben`     | `Това име е заето`             |

- `GET /greeting?name=Ann` answers `{ text }`.
- `GET /cart?items=2` answers `{ text }`; `items` is a whole number of at least 0. The count is written as the language writes numbers: `1,234` in English, `1.234` in German.
- `POST /names` takes `{ name }`. A name under 3 characters is a `400`, where the entry for `name` in the list `errors` has the message "short name" in the caller's language. `admin` is a `409` whose `detail` is "taken name" in that language. Another name is answered with `201` and `{ name }`.

A cache in front of the shop must not give one caller the other's language: every answer with a text of the table names its language in `Content-Language` and says in `Vary` what it depends on.

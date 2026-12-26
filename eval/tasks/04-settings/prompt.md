An app that is configured with environment variables:

| Variable      | Rule                                        |
| ------------- | ------------------------------------------- |
| `SHOP_NAME`   | required, not empty                         |
| `SIGNING_KEY` | required, at least 16 characters            |
| `PAGE_SIZE`   | a whole number from 1 to 100, by default 20 |
| `BETA`        | `true` or `false`, by default false         |

The variables are read and checked when the app is built. When something is wrong `build` fails, with an error that names every variable that is missing or invalid.

- `GET /settings` answers `{ shopName, pageSize, beta }`, a text, a number and a boolean.
- `POST /signatures` takes `{ text }` and answers `201` with `{ signature }`: the HMAC-SHA256 of the text with `SIGNING_KEY`, in hex.
- When the app has started it logs one line, `Configured`, with the names and values of the settings. The signing key is in no answer and no log line.

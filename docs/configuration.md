# Configuration

`createConfig` turns a schema into an injectable, typed configuration object. It reads
`process.env` by default.

```ts
import { createConfig, Injectable, inject } from 'hinojs'
import { z } from 'zod'

export const Env = createConfig(
  z.object({
    DATABASE_URL: z.url(),
    PORT: z.coerce.number().default(3000),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  }),
  { name: 'environment' },
)

@Injectable()
class Database {
  private env = inject(Env) // { DATABASE_URL: string; PORT: number; LOG_LEVEL: ... }
}
```

The values are read and checked once, when the first provider that injects `Env` is
created, which is during boot. The result is frozen.

## Failing early

If the configuration is wrong, the app does not start, and the error lists every problem:

```
hino: invalid environment:
  DATABASE_URL: Invalid input: expected string, received undefined
  PORT: Invalid input: expected number, received NaN
```

It is a `ConfigError`, which `hinojs` exports: its `issues` are a list of `{ path, message }`.

## Other sources

```ts
const Settings = createConfig(schema, { source: () => JSON.parse(readFileSync('settings.json', 'utf8')) })
```

Use `parseConfig(schema, options)` to get the value without a token, for example before
the app exists:

```ts
const env = parseConfig(schema)
await listen(app, { port: env.PORT })
```

## In tests

Replace the token like any other provider:

```ts
const app = await createTestApp({
  controllers,
  overrides: [{ provide: Env, useValue: { DATABASE_URL: 'postgres://test', PORT: 0, LOG_LEVEL: 'error' } }],
})
```

The value of an override is not read by the schema, so it gets no defaults: a setting that you leave out is `undefined`.
To have them, let the schema read your values:

```ts
const app = await createTestApp({
  controllers,
  overrides: [{ provide: Env, useValue: parseConfig(schema, { source: { DATABASE_URL: 'postgres://test' } }) }],
})
```

## Example

The [config example](../examples/config/app.ts) has a schema, a service that injects the values and a test
that replaces them.

All the examples are described in [Examples](examples.md).

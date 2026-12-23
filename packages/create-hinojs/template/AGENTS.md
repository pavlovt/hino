# Notes for coding agents

## Hino

This project uses Hino (the npm package `hinojs`), not NestJS. The decorator names are
Nest's, but the API is not:

- No `@Body()`, `@Param()` or `@Query()`: a route takes schemas, `@Post('', { body })`, and
  the handler receives `({ params, query, body }, c)`.
- No constructor injection: `private users = inject(UserService)` as a field.
- No `@Module`: `createApp({ controllers: [...] })`.
- No pipes, interceptors or exception filters: schemas, middleware and `mapError`.
- No `experimentalDecorators`, `emitDecoratorMetadata` or `reflect-metadata`.

Before writing Hino code, read `node_modules/hinojs/docs/for-agents.md`. The guides are in
`node_modules/hinojs/docs` (`llms.txt` lists them), and `node_modules/hinojs/examples` has one
small tested app per feature (`README.md` there is an index by task). Copy from an example.

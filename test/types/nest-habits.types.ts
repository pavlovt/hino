// The compile-time half of test/nest-habits.test.ts. What Nest has and Hino does not is not
// exported, so the habit fails in the editor before it fails at boot. docs/for-agents.md
// promises each of these errors. This file is type-checked by `pnpm typecheck` and never run.
import { z } from 'zod'
import * as hino from '../../src/index.js'
import { Controller, Get, type Input, Post } from '../../src/index.js'

// No parameter decorators: inputs are schemas on the route.
// @ts-expect-error
hino.Body
// @ts-expect-error
hino.Param
// @ts-expect-error
hino.Query
// @ts-expect-error
hino.Headers
// @ts-expect-error
hino.Req
// @ts-expect-error
hino.Res

// No modules: createApp({ controllers }) and @Injectable().
// @ts-expect-error
hino.Module
// @ts-expect-error
hino.Global

// No constructor injection by token: inject(TOKEN).
// @ts-expect-error
hino.Inject

// No exception filters, interceptors or pipes: mapError, middleware classes, schemas.
// @ts-expect-error
hino.Catch
// @ts-expect-error
hino.UseFilters
// @ts-expect-error
hino.UseInterceptors
// @ts-expect-error
hino.UsePipes
// @ts-expect-error
hino.ValidationPipe
// @ts-expect-error
hino.ParseIntPipe

const createNote = { params: z.object({ id: z.coerce.number() }), body: z.object({ text: z.string() }) }

@Controller('notes')
export class NoteController {
  // (A decorator on a parameter, `create(@Body() dto)`, is a syntax error with standard
  // decorators, TS1206. It cannot be written here: the linter refuses to parse it too.)

  // Nest's handler shape, positional arguments, does not match the route's schemas.
  // @ts-expect-error
  @Post(':id/b', createNote)
  b(id: number, dto: { text: string }) {
    return { id, dto }
  }

  // A DTO type that disagrees with the schema.
  // @ts-expect-error
  @Post(':id/c', createNote)
  c({ body }: { body: { text: number } }) {
    return body
  }

  // A body where the route declares none.
  // @ts-expect-error
  @Get('d')
  d({ body }: { body: { text: string } }) {
    return body
  }

  // The Hino shape.
  @Post(':id/e', createNote)
  e({ params, body }: Input<typeof createNote>) {
    return { id: params.id, text: body.text }
  }
}

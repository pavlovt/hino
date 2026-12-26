// The routes that both groups have.
import { Controller, Delete, Get, Post, Public, Put, Use } from 'hinojs'
import type { Context, MiddlewareHandler } from 'hono'
import { stream } from 'hono/streaming'
import {
  EXPORT_TYPE,
  exportRows,
  HELLO,
  LAYERS,
  RESOURCES,
  ROWS,
  resourceAnswer,
  TEXT,
} from '../../shared/data.js'

const layer: MiddlewareHandler<{ Variables: { layers?: number } }> = async (c, next) => {
  c.set('layers', (c.get('layers') ?? 0) + 1)
  await next()
}

@Public()
@Controller()
export class PlainController {
  @Get('text')
  text() {
    return TEXT
  }

  @Get('json')
  json() {
    return HELLO
  }

  @Get('hello/:name')
  hello({ params }: { params: { name: string } }) {
    return { message: `Hello, ${params.name}` }
  }

  @Get('rows')
  rows() {
    return ROWS
  }

  @Get('export')
  export(_input: unknown, c: Context) {
    c.header('content-type', EXPORT_TYPE)
    return stream(c, async (out) => {
      for await (const chunk of exportRows()) await out.write(chunk)
    })
  }

  @Get('layers')
  @Use(...Array.from({ length: LAYERS }, () => layer))
  layers(_input: unknown, c: Context) {
    return { layers: c.get('layers') }
  }
}

function resource(name: string) {
  @Public()
  @Controller(name)
  class ResourceController {
    @Get()
    list() {
      return resourceAnswer(name)
    }

    @Post()
    create() {
      return resourceAnswer(name)
    }

    @Put(':id')
    replace({ params }: { params: { id: string } }) {
      return resourceAnswer(name, params.id)
    }

    @Delete(':id')
    remove({ params }: { params: { id: string } }) {
      return resourceAnswer(name, params.id)
    }

    @Get(':id')
    show({ params }: { params: { id: string } }) {
      return resourceAnswer(name, params.id)
    }
  }
  return ResourceController
}

/** The 200 routes. They go last in `controllers`. */
export const resourceControllers = RESOURCES.map(resource)

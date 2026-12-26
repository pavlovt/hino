// The routes that both groups have, for both adapters.
import {
  Controller,
  Delete,
  type DynamicModule,
  Get,
  Header,
  type MiddlewareConsumer,
  Module,
  type ModuleMetadata,
  type NestMiddleware,
  type NestModule,
  Param,
  Post,
  Put,
  Req,
  type Type,
} from '@nestjs/common'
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
import { Public } from './public.js'

interface Layered {
  layers?: number
  /** Middleware gets the request of Node, and a controller on Fastify the one of Fastify around it. */
  raw?: Layered
}

// A class for each: Nest runs a class that is given five times once.
const layers = Array.from({ length: LAYERS }, () => {
  class Layer implements NestMiddleware {
    use(request: Layered, _response: unknown, next: () => void) {
      request.layers = (request.layers ?? 0) + 1
      next()
    }
  }
  return Layer
})

@Public()
@Controller()
class PlainController {
  @Get('text')
  @Header('content-type', 'text/plain') // a string is HTML by default on Express
  text() {
    return TEXT
  }

  @Get('json')
  json() {
    return HELLO
  }

  @Get('hello/:name')
  hello(@Param('name') name: string) {
    return { message: `Hello, ${name}` }
  }

  @Get('rows')
  rows() {
    return ROWS
  }

  @Get('export')
  @Header('content-type', EXPORT_TYPE)
  export() {
    return exportRows()
  }

  @Get('layers')
  layers(@Req() request: Layered) {
    return { layers: (request.raw ?? request).layers }
  }
}

function resource(name: string): Type {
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
    replace(@Param('id') id: string) {
      return resourceAnswer(name, id)
    }

    @Delete(':id')
    remove(@Param('id') id: string) {
      return resourceAnswer(name, id)
    }

    @Get(':id')
    show(@Param('id') id: string) {
      return resourceAnswer(name, id)
    }
  }
  return ResourceController
}

@Module({})
export class AppModule implements NestModule {
  /** The 200 routes go last. */
  static with({ controllers = [], providers = [] }: ModuleMetadata): DynamicModule {
    return {
      module: AppModule,
      controllers: [PlainController, ...controllers, ...RESOURCES.map(resource)],
      providers,
    }
  }

  configure(consumer: MiddlewareConsumer) {
    consumer.apply(...layers).forRoutes('layers')
  }
}

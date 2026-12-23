import { Controller, Get, type Input, inject } from 'hinojs'
import { z } from 'zod'
import { GreetingService } from './greeting.service.js'

// What the route accepts. The request is checked against it, and `Input` gives the handler its types.
const hello = { params: z.object({ name: z.string().max(50) }) }

@Controller('hello')
export class HelloController {
  private greetings = inject(GreetingService)

  @Get(':name', hello)
  hello({ params }: Input<typeof hello>) {
    return this.greetings.greet(params.name)
  }
}

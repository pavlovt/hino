import { Controller, Get, type MessageEvent, Sse, SseSignal } from '@nestjs/common'
import { from, map, type Observable } from 'rxjs'
import { type Caller as Claims, me } from '../../shared/caller.js'
import { failure } from '../../shared/data.js'
import { Feed } from '../../shared/feed.js'
import { Shop } from '../../shared/shop.js'
import { Caller, Customer } from './guard.js'
import { Public } from './public.js'

/** The routes without input, which are the same for both ways of validating. */
@Controller()
export class AccountController {
  constructor(
    private readonly shop: Shop,
    private readonly feed: Feed,
  ) {}

  @Get('me')
  me(@Caller() caller: Claims) {
    return me(caller)
  }

  @Get('overview')
  overview(@Customer() customer: number) {
    return this.shop.overview(customer)
  }

  @Public()
  @Get('failure')
  fail() {
    throw failure()
  }

  @Public()
  @Sse('feed')
  events(@SseSignal() signal: AbortSignal): Observable<MessageEvent> {
    return from(this.feed.subscribe(signal)).pipe(
      map(({ id, event, data }) => ({ id: String(id), type: event, data })),
    )
  }
}

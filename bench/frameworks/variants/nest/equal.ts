import type { PipeTransform, Type } from '@nestjs/common'
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core'
import { Feed } from '../../shared/feed.js'
import type { Services } from '../../shared/run.js'
import { Shop } from '../../shared/shop.js'
import { AccountController } from './account.js'
import { ProblemFilter } from './errors.js'
import { SignedInGuard } from './guard.js'
import { AppModule } from './plain.js'

/** The pipe that validates, and the controllers with the input that it validates. */
export interface Validation {
  pipe: Type<PipeTransform>
  controllers: Type[]
}

/** `files` has the uploads, which the two adapters do differently. */
export const equalModule = ({ shop, feed }: Services, { pipe, controllers }: Validation, files: Type) =>
  AppModule.with({
    controllers: [AccountController, ...controllers, files],
    providers: [
      { provide: Shop, useValue: shop },
      { provide: Feed, useValue: feed },
      { provide: APP_GUARD, useClass: SignedInGuard },
      { provide: APP_PIPE, useClass: pipe },
      { provide: APP_FILTER, useClass: ProblemFilter },
    ],
  })

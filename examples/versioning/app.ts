/**
 * API versions: two versions of a controller side by side, and one route that both share.
 *
 * Guide: docs/controllers.md, section "API versions"
 *
 * Not like Nest: no `app.enableVersioning()` after the app exists. `versioning` is an option
 * of `createApp`, and the app does not start when a controller has a version without it.
 * The decorators are Nest's: `@Controller({ path, version })` and `@Version()`. The version
 * is a string, and `VERSION_NEUTRAL` is simply a route without one.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  inject,
  Version,
  type Versioning,
} from 'hinojs'

@Injectable()
export class UserStore {
  all = () => [{ id: 1, firstName: 'Ada', lastName: 'Lovelace' }]
}

// Version 1 answered with one `name` field. It stays as it is for the clients that use it.
@Controller({ path: 'users', version: '1' })
export class UsersV1Controller {
  private users = inject(UserStore)

  @Get()
  list() {
    return this.users.all().map((user) => ({ id: user.id, name: `${user.firstName} ${user.lastName}` }))
  }
}

@Controller({ path: 'users', version: '2' })
export class UsersV2Controller {
  private users = inject(UserStore)

  @Get()
  list() {
    return this.users.all()
  }
}

@Controller('reports')
export class ReportController {
  // One handler for both versions. `@Version` on a route replaces the controller's version.
  @Get('users')
  @Version(['1', '2'])
  users() {
    return { users: 1 }
  }

  // No version: not versioned. With path versioning it is `/reports/status`, and with a
  // version header it answers whatever the header says, also when there is none.
  @Get('status')
  status() {
    return { ok: true }
  }
}

export const options = {
  controllers: [UsersV1Controller, UsersV2Controller, ReportController],
} satisfies AppOptions

// `{ type: 'path' }`: GET /v1/users and GET /v2/users.
// `{ type: 'header', header: 'x-api-version' }`: GET /users with the header `x-api-version: 2`.
// `{ type: 'media-type' }`: GET /users with `Accept: application/json;v=2`.
export const buildApp = (versioning: Versioning = { type: 'path' }) => createApp({ ...options, versioning })

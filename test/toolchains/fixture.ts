// One decorated class that uses everything hino relies on: a class decorator,
// method decorators, a field initialiser and decorator metadata.
;(Symbol as { metadata?: symbol }).metadata ??= Symbol.for('Symbol.metadata')

function Tag(name: string) {
  return <T extends abstract new (...args: never[]) => unknown>(
    _value: T,
    context: ClassDecoratorContext<T>,
  ) => {
    context.metadata.tag = name
  }
}

function Route(path: string) {
  return <This, A extends unknown[], R>(
    _value: (this: This, ...args: A) => R,
    context: ClassMethodDecoratorContext<This, (this: This, ...args: A) => R>,
  ) => {
    const own = Object.hasOwn(context.metadata, 'routes') ? (context.metadata.routes as string[]) : []
    own.push(`${String(context.name)}:${path}`)
    context.metadata.routes = own
  }
}

@Tag('users')
class UserController {
  greeting = 'hi'

  @Route('/a')
  a() {
    return this.greeting
  }

  @Route('/b')
  b() {
    return 2
  }
}

@Tag('admins')
class AdminController extends UserController {
  @Route('/c')
  c() {
    return 3
  }
}

type WithMetadata = { [Symbol.metadata]?: Record<string, unknown> | null }
const meta = (UserController as WithMetadata)[Symbol.metadata]
const childMeta = (AdminController as WithMetadata)[Symbol.metadata]

export const result = JSON.stringify({
  tag: meta?.tag,
  routes: meta?.routes,
  field: new UserController().a(),
  childTag: childMeta?.tag,
  childRoutes: childMeta?.routes,
  inherits: childMeta ? Object.getPrototypeOf(childMeta) === meta : false,
})

export const expected = JSON.stringify({
  tag: 'users',
  routes: ['a:/a', 'b:/b'],
  field: 'hi',
  childTag: 'admins',
  childRoutes: ['c:/c'],
  inherits: true,
})

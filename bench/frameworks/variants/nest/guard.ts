import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { type Caller as Claims, callerOf } from '../../shared/caller.js'
import { Public } from './public.js'

@Injectable()
export class SignedInGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    if (this.reflector.getAllAndOverride(Public, [context.getHandler(), context.getClass()])) return true
    const request = context.switchToHttp().getRequest()
    request.caller = await callerOf(request.headers.authorization)
    if (!request.caller) throw new UnauthorizedException()
    return true
  }
}

export const Caller = createParamDecorator(
  (_: unknown, context: ExecutionContext): Claims => context.switchToHttp().getRequest().caller,
)
export const Customer = createParamDecorator((_: unknown, context: ExecutionContext) =>
  Number(context.switchToHttp().getRequest().caller.sub),
)

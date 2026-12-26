import { Reflector } from '@nestjs/core'

/** The guard of the application lets everybody in. */
export const Public = Reflector.createDecorator<true | undefined>({ transform: () => true })

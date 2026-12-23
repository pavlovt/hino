import { Injectable } from 'hino'

/** A service: a class that other classes get with `inject()`. One instance for the app. */
@Injectable()
export class GreetingService {
  greet(name: string) {
    return { message: `Hello, ${name}` }
  }
}

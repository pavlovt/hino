// A process of its own for test/tasks/process.test.ts: node --import tsx test/tasks/fixture.ts <command>
import { Injectable, inject, Logger, type OnApplicationShutdown } from '../../src/index.js'
import { command, consoleCommand, runCommands } from '../../src/tasks/index.js'

@Injectable()
export class Greeter implements OnApplicationShutdown {
  greet = () => 'hello'
  onApplicationShutdown(signal?: string) {
    process.stderr.write(`closed ${signal ?? 'at the end'}\n`)
  }
}

// What Windows cannot send to a child, the child sends to itself, as Node does when one arrives.
const signal = (name: NodeJS.Signals) => process.emit(name, name)
/** Keeps the process alive, as a query that runs does. */
const busy = () => new Promise<never>(() => setInterval(() => {}, 1_000))

const twin = () => {
  @Injectable()
  class Twin {}
  return Twin
}
@Injectable()
class Buffer {}

await runCommands(
  { providers: [Greeter, twin(), twin(), Buffer] },
  {
    hello: command({
      run: async () => {
        const greeter = inject(Greeter)
        inject(Logger).info('a line of the log')
        console.log(greeter.greet())
      },
    }),
    fail: command({
      run: () => {
        throw new Error('it broke')
      },
    }),
    interrupted: command({
      run: (_args, context) =>
        new Promise((resolve) => {
          const timer = setInterval(() => {}, 1_000)
          context.signal.addEventListener('abort', () => {
            clearInterval(timer)
            resolve(undefined)
          })
          signal('SIGINT')
        }),
    }),
    stubborn: command({
      run: () => {
        signal('SIGTERM')
        console.log('still here')
        // Not from inside the first: a person presses again later.
        setImmediate(() => signal('SIGTERM'))
        return busy()
      },
    }),
    unsettled: command({ run: () => new Promise(() => {}) }),
    lingers: command({
      run: () => {
        setInterval(() => {}, 1_000)
      },
    }),
    console: consoleCommand,
  },
)

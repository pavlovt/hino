// The process that `startLoad()` starts, and ends when it has the result: a process that ends by itself
// may be gone before its last message is read. When the parent is gone, nothing keeps this one alive.
import { generate, type LoadOptions } from './generator.js'

process.once('message', async (options: LoadOptions) => {
  const ready = () =>
    new Promise<void>((resolve) => {
      process.once('message', () => resolve())
      process.send?.({ ready: true })
    })
  const answer = await generate(options, ready).then(
    (result) => ({ result }),
    (error: unknown) => ({ error: String(error) }),
  )
  process.send?.(answer)
})

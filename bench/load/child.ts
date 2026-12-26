// The process that `runLoad()` starts, and ends when it has the result: a process that ends by itself
// may be gone before its last message is read. When the parent is gone, nothing keeps this one alive.
import { generate, type LoadOptions } from './generator.js'

process.on('message', async (options: LoadOptions) => {
  const answer = await generate(options).then(
    (result) => ({ result }),
    (error: unknown) => ({ error: String(error) }),
  )
  process.send?.(answer)
})

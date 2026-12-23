import { expected, result } from './fixture.js'

if (result !== expected) {
  console.error(`MISMATCH\n  got      ${result}\n  expected ${expected}`)
  process.exit(1)
}
console.log('ok')

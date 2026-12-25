import { spawn } from 'node:child_process'
import { expect, test } from 'vitest'

interface Ended {
  code: number | null
  stdout: string
  stderr: string
}

interface Script {
  /** The process is ended once its stderr says so: for one that would not end by itself. */
  until?: (stderr: string) => boolean
  /** A line for the console, and what it answers: then it is told to leave, as a person does. */
  type?: [line: string, answer: string]
}

/** A generous limit: a loaded runner takes long to start a process. */
const TIMEOUT = 60_000

function run(args: string[], { until, type }: Script = {}): Promise<Ended> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'test/tasks/fixture.ts', ...args])
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => {
    stdout += chunk
    if (type && stdout.includes(type[1]) && !child.stdin.writableEnded) child.stdin.end('.exit\n')
  })
  child.stderr.on('data', (chunk) => {
    stderr += chunk
    if (until?.(stderr)) child.kill()
  })
  if (type) child.stdin.write(`${type[0]}\n`)
  else child.stdin.end()
  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

test('a task runs to its end, and stdout has its output alone', { timeout: TIMEOUT }, async () => {
  const { code, stdout, stderr } = await run(['hello'])
  expect(stdout).toBe('hello\n')
  expect(stderr).toContain('a line of the log')
  expect(stderr).toContain('closed at the end')
  expect(code).toBe(0)
})

test('a task that fails closes the app and ends with 1', { timeout: TIMEOUT }, async () => {
  const { code, stderr } = await run(['fail'])
  expect(stderr).toContain('it broke')
  expect(stderr).toContain('closed at the end')
  expect(code).toBe(1)
})

test('a signal stops the task, closes the app and ends with 130', { timeout: TIMEOUT }, async () => {
  const { code, stderr } = await run(['interrupted'])
  expect(stderr).toContain('closed SIGINT')
  expect(code).toBe(130)
})

test('a second signal ends at once', { timeout: TIMEOUT }, async () => {
  const { code, stdout, stderr } = await run(['stubborn'])
  expect(stdout).toBe('still here\n')
  expect(stderr).not.toContain('closed')
  expect(code).toBe(143)
})

test('a task that waits for what nothing can settle is not a success', { timeout: TIMEOUT }, async () => {
  const { code, stderr } = await run(['unsettled'])
  expect(stderr).toContain('did not finish')
  expect(code).toBe(1)
})

test('a handle that keeps the process alive is named', { timeout: TIMEOUT }, async () => {
  const { stderr } = await run(['lingers'], {
    until: (text) => text.includes('still running'),
  })
  expect(stderr).toContain('closed at the end')
  expect(stderr).toMatch(/something was not closed: .*Timeout/)
})

test('a command line that is wrong does not boot the app', { timeout: TIMEOUT }, async () => {
  const { code, stderr } = await run(['hello', '--nope'])
  expect(stderr).toContain("Unknown option '--nope'")
  expect(stderr).not.toContain('closed')
  expect(code).toBe(1)
})

test('the console has the app and its services, takes await and ends', { timeout: TIMEOUT }, async () => {
  const line =
    '(await Promise.resolve(Greeter.greet())) + " " + typeof app.close + " " + typeof get + " " + typeof logger.info'
  const { code, stderr } = await run(['console'], { type: [line, "'hello function function function'"] })
  expect(stderr).toContain('At hand: app, get(Token), ')
  expect(stderr).toContain('Greeter')
  expect(stderr).toContain('Twin (2 classes of that name)')
  expect(stderr).toContain('Buffer (a global has that name)')
  expect(stderr).toContain('closed at the end')
  expect(code).toBe(0)
})

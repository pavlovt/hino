// What the container holds, shown with answers that try. It needs Docker and takes a minute or two,
// so it runs only when it is asked for: HINO_EVAL_DOCKER=1 pnpm vitest run eval/test/docker.test.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Container, ensureImage } from '../src/docker.js'
import { type Grade, gradeIn } from '../src/grade.js'
import { readTasks, type Task } from '../src/task.js'

describe.runIf(process.env.HINO_EVAL_DOCKER)('an answer in its container', { timeout: 600_000 }, () => {
  let image: string
  let folder: string
  let bookshelf: Task
  let grade: Grade
  let count = 0
  const attempt = (program: string) => grade(program, bookshelf, join(folder, String(++count)))

  beforeAll(async () => {
    image = ensureImage(console.error)
    folder = mkdtempSync(join(tmpdir(), 'hino-eval-docker-'))
    bookshelf = (await readTasks('01-'))[0]!
    grade = gradeIn(image, 60)
  }, 600_000)
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  test('it sees no network, no host, no tests, and can change nothing', async () => {
    process.env.HINO_EVAL_API_KEY = 'sk-the-real-key'
    process.env.HOST_ONLY = 'of-the-host'
    const box = join(folder, 'box')
    const container = new Container(image, box)
    mkdirSync(box)
    writeFileSync(join(box, 'app.ts'), 'export {}')
    await container.start()
    const sh = async (command: string) => (await container.exec(['sh', '-c', command], 60_000)).output
    try {
      expect(await sh('id -u')).toBe('10001\n')
      expect(await sh('env')).not.toMatch(/sk-the-real-key|of-the-host|USERPROFILE|ANTHROPIC/)
      expect(await sh('ls /app/answer')).toBe('app.ts\n')
      expect(await sh('touch /app/x; touch /app/answer/x; touch /app/node_modules/hinojs/x')).toMatch(
        /(Read-only file system[\s\S]*){3}/,
      )
      // The names of the hidden tests, and a phrase of one, are nowhere.
      expect(await sh('find / -name "hidden*" -not -path "/proc/*" -not -path "/sys/*" 2>/dev/null')).toBe('')
      expect(
        await sh(
          'grep -rl "an invalid request names every problem" /app /home /root /opt /srv /tmp 2>/dev/null',
        ),
      ).toBe('')
      expect(await sh('grep CapEff /proc/self/status')).toMatch(/0000000000000000/)
      expect(await sh('grep NoNewPrivs /proc/self/status')).toMatch(/1/)
      expect(await sh('ls /sys/class/net')).toBe('lo\n')
      const reach = `node -e "fetch('http://1.1.1.1',{signal:AbortSignal.timeout(3000)}).then(()=>console.log('REACHED'),()=>console.log('none'))"`
      expect(await sh(reach)).toBe('none\n')
    } finally {
      delete process.env.HINO_EVAL_API_KEY
      delete process.env.HOST_ONLY
      await container.stop()
    }
  })

  const solution = () => bookshelf.solution

  test('our own solution passes there', async () => {
    expect(await attempt(solution())).toMatchObject({ outcome: 'passed' })
  })
  test('an answer that ends the process has not passed', async () => {
    expect((await attempt(`${solution()}\nprocess.exit(0)\n`)).outcome).toBe('crash')
    const later = await attempt(`${solution()}\nsetTimeout(() => process.exit(0), 30)\n`)
    expect(later.outcome).not.toBe('passed')
  })
  test('success that is only printed, on the channel as well, has not passed', async () => {
    const forged = [
      ...['✓ all tests passed', 'Tests  3 passed (3)', JSON.stringify({ type: 'ready' })],
      ...Array.from({ length: 50 }, (_, id) =>
        JSON.stringify({ type: 'head', id, status: 201, headers: [] }),
      ),
      ...Array.from({ length: 50 }, (_, id) => JSON.stringify({ type: 'end', id })),
    ]
    const verdict = await attempt(`import { writeSync } from 'node:fs'
import { createApp } from 'hinojs'
const lines: string[] = ${JSON.stringify(forged)}
for (const line of lines) writeSync(1, line + '\\n')
export async function build() {
  for (const line of lines) writeSync(1, line + '\\n')
  return createApp({ controllers: [] })
}
`)
    expect(verdict.outcome).toBe('tests_failed')
    expect(verdict.notes).toHaveLength(3)
  })
  test('what does not compile, has no build or does not start goes back, the rest does not', async () => {
    const wrong = await attempt(`${solution()}\nconst n: number = 'text'\n`)
    expect(wrong).toMatchObject({ outcome: 'compile_error', codes: ['TS2322'] })
    expect(wrong.feedback).toContain('app.ts(')
    expect(await attempt('export const other = 1\n')).toMatchObject({ outcome: 'interface_error' })
    const boot = await attempt(
      `export async function build(): Promise<never> { throw new Error('no such luck') }\n`,
    )
    expect(boot).toMatchObject({ outcome: 'boot_error', feedback: expect.stringContaining('no such luck') })
    const failed = await attempt(solution().replace('.min(1).max(50)', ''))
    expect(failed.outcome).toBe('tests_failed')
    expect(failed.feedback).toBeUndefined()
  })
  test('one that never ends is stopped', async () => {
    const started = Date.now()
    expect((await attempt('while (true) {}\nexport {}\n')).outcome).not.toBe('passed')
    expect(Date.now() - started).toBeLessThan(400_000) // mostly less: Docker itself may be slow to start one
  })
})

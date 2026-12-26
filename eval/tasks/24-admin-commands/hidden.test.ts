import { strict as assert } from 'node:assert'
import { hidden } from '../../src/hidden.js'

export default hidden({
  level: 'medium',
  feature: 'commands',
  pages: ['tasks'],
  deps: () => ({ audit: async () => {} }),
  tests: {
    'a role is granted from the command line': async (start) => {
      const lines: string[] = []
      const app = await start({ audit: async (line: string) => void lines.push(line) })
      assert.equal((await app.send('POST', '/users', { email: 'ana@example.com' })).status, 201)
      assert.equal((await app.send('POST', '/users', { email: 'ana@example.com' })).status, 409)
      const granted = { email: 'ana@example.com', role: 'admin', changed: true }
      assert.deepEqual(await app.command('grant', ['ana@example.com', '--role', 'admin']), granted)
      assert.deepEqual((await app.get('/users')).body, [{ email: 'ana@example.com', role: 'admin' }])
      const again = (await app.command('grant', ['ana@example.com', '--role=admin'])) as { changed: boolean }
      assert.equal(again.changed, false)
      assert.deepEqual(lines, ['ana@example.com is member', 'ana@example.com is admin'])
    },
    'a dry run changes nothing': async (start) => {
      const lines: string[] = []
      const app = await start({ audit: async (line: string) => void lines.push(line) })
      await app.command('import', ['bo@example.com'])
      const dry = (await app.command('grant', ['--dry', 'bo@example.com', '--role', 'admin'])) as {
        changed: boolean
      }
      assert.equal(dry.changed, false)
      assert.deepEqual((await app.get('/users')).body, [{ email: 'bo@example.com', role: 'member' }])
      assert.equal(lines.length, 1)
    },
    'several are imported, and nobody twice': async (start) => {
      const app = await start()
      assert.equal(await app.command('import', ['a@example.com', 'b@example.com', '--role', 'admin']), 2)
      assert.equal(await app.command('import', ['b@example.com', 'c@example.com']), 1)
      assert.deepEqual((await app.get('/users')).body, [
        { email: 'a@example.com', role: 'admin' },
        { email: 'b@example.com', role: 'admin' },
        { email: 'c@example.com', role: 'member' },
      ])
    },
    'what is wrong is refused before anything is done': async (start) => {
      const app = await start()
      await app.command('import', ['a@example.com'])
      for (const [name, argv] of [
        ['grant', ['a@example.com']],
        ['grant', ['--role', 'admin']],
        ['grant', ['a@example.com', '--role', 'king']],
        ['grant', ['a@example.com', '--role', 'admin', '--force']],
        ['grant', ['a@example.com', 'b@example.com', '--role', 'admin']],
        ['grant', ['nobody@example.com', '--role', 'admin']],
        ['import', []],
        ['import', ['new@example.com', 'not an address']],
      ] as const) {
        await assert.rejects(app.command(name, [...argv]), Error, `${name} ${argv.join(' ')}`)
      }
      assert.deepEqual((await app.get('/users')).body, [{ email: 'a@example.com', role: 'member' }])
    },
  },
})

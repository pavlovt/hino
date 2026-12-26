import { strict as assert } from 'node:assert'
import { eventually, hidden, sleep } from '../../src/hidden.js'

interface Mail {
  from: string
  to: string[]
  subject: string
  text: string
  html: string
}

export default hidden({
  level: 'easy',
  feature: 'mail',
  pages: ['mail'],
  deps: () => ({ deliver: async () => {} }),
  tests: {
    'a welcome mail after the answer': async (start) => {
      const mails: Mail[] = []
      const app = await start({
        deliver: async (mail: Mail) => {
          await sleep(600)
          mails.push(mail)
        },
      })
      const began = Date.now()
      const answer = await app.send('POST', '/sign-ups', { email: 'ana@example.com', name: 'Ana' })
      assert.ok(Date.now() - began < 500)
      assert.equal(answer.status, 201)
      assert.deepEqual(answer.body, { id: 1 })
      await eventually(() => assert.equal(mails.length, 1))
      const [mail] = mails
      assert.equal(mail!.from, 'hello@shop.example')
      assert.deepEqual(mail!.to, ['ana@example.com'])
      assert.equal(mail!.subject, 'Welcome, Ana')
      assert.equal(mail!.text.trim(), 'Hello Ana, your account is ready.')
      assert.match(mail!.html, /<p>\s*Hello Ana, your account is ready\.\s*<\/p>/)
    },
    // The mistake: what a user typed becomes markup in somebody's mail program.
    'a name is text in the HTML': async (start) => {
      const mails: Mail[] = []
      const app = await start({ deliver: async (mail: Mail) => void mails.push(mail) })
      const name = '<img src=x onerror=1> & "Bo"'
      assert.equal((await app.send('POST', '/sign-ups', { email: 'bo@example.com', name })).status, 201)
      await eventually(() => assert.equal(mails.length, 1))
      assert.ok(!mails[0]!.html.includes('<img'))
      assert.match(mails[0]!.html, /&lt;img src=x onerror=1(&gt;|>) &amp; /)
      assert.ok(mails[0]!.text.includes(name))
      for (const wrong of [{ name: 'Bo\r\nBcc: all@example.com' }, { name: '' }, { email: 'bo' }]) {
        const body = { email: 'bo@example.com', name: 'Bo', ...wrong }
        assert.equal((await app.send('POST', '/sign-ups', body)).status, 400)
      }
    },
    'a check waits for the mail server': async (start) => {
      let refuse = false
      const mails: Mail[] = []
      const app = await start({
        deliver: async (mail: Mail) => {
          await sleep(50)
          if (refuse) throw new Error('550 relay-7.internal says no to cy@example.com')
          mails.push(mail)
        },
      })
      const good = await app.send('POST', '/mail-checks', { to: 'cy@example.com' })
      assert.equal(good.status, 200)
      assert.deepEqual(good.body, { sent: true })
      assert.equal(mails[0]?.subject, 'Check')
      refuse = true
      const bad = await app.send('POST', '/mail-checks', { to: 'cy@example.com' })
      assert.equal(bad.status, 502)
      assert.ok(!/550|relay/.test(bad.text))
      await app.send('POST', '/sign-ups', { email: 'cy@example.com', name: 'Cy' })
      await sleep(200)
      assert.ok(!app.logs().includes('cy@example.com'))
    },
  },
})

import { runCommand } from 'hinojs/tasks'
import { connect } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { commands } from '../commands.js'
import { testHelpdesk } from '../testing.js'

test('what one writes, the other side sees, and nobody in another ticket', async () => {
  const desk = await testHelpdesk()
  const [ada, sam] = [await desk.person({ name: 'Ada' }), await desk.person({ role: 'staff' })]
  const [mine, other] = [await desk.ticket(ada.id), await desk.ticket(ada.id)]
  const page = await connect(desk.app, `/tickets/${mine.id}/live`, { headers: sam.browser })
  const elsewhere = await connect(desk.app, `/tickets/${other.id}/live`, { headers: sam.browser })
  const own = await connect(desk.app, `/tickets/${mine.id}/live`, { headers: ada.browser })
  expect((await page.next('state')).data).toEqual({ status: 'open', lastComment: expect.any(Number) })

  own.send('typing')
  await page.next('typing')
  await desk.form(`/tickets/${mine.id}/comments`, ada.browser, { text: 'Still on fire' })
  expect((await page.next('comment')).data).toMatchObject({ author: 'Ada', text: 'Still on fire' })
  await desk.form(`/tickets/${mine.id}/close`, ada.browser)
  await page.next('closed')
  expect(elsewhere.messages.map(({ event }) => event)).toEqual(['state'])

  await desk.form('/sign-out', sam.browser)
  expect((await page.closed).code).toBe(4401)
  await desk.app.close()
})

/** Reads the stream until it has `text` in it. */
async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, text: string) {
  const decoder = new TextDecoder()
  let read = ''
  while (!read.includes(text)) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`The stream ended with: ${read}`)
    read += decoder.decode(value, { stream: true })
  }
  return read
}

test('the feed goes on where the page was made, and ends with the session', async () => {
  const desk = await testHelpdesk()
  const [ada, sam] = [await desk.person(), await desk.person({ role: 'staff' })]
  const { html } = await desk.page('/', sam.browser)
  const lastEventId = /data-feed="([^"]+)"/.exec(html)![1]!
  await desk.ticket(ada.id, 'While nobody was connected')

  const headers = { ...sam.browser, 'last-event-id': lastEventId }
  const response = await desk.app.request('/api/feed', { headers })
  const reader = response.body!.getReader()
  expect(await readUntil(reader, '\n\ndata')).toContain('id: ')
  await desk.form('/sign-out', sam.browser)
  await desk.ticket(ada.id, 'Not for somebody who is gone')
  let rest = ''
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    rest += new TextDecoder().decode(part.value)
  }
  expect(rest).not.toContain('Not for somebody')

  expect((await desk.app.request('/api/feed', { headers: ada.browser })).status).toBe(403)
  await desk.app.close()
})

test('who is no longer of the staff loses the feed and the open tickets, and stays signed in', async () => {
  const desk = await testHelpdesk()
  const [ada, sam] = [await desk.person(), await desk.person({ role: 'staff' })]
  const { id } = await desk.ticket(ada.id)
  const page = await connect(desk.app, `/tickets/${id}/live`, { headers: sam.browser })
  await page.next('state')
  const response = await desk.app.request('/api/feed', { headers: sam.browser })
  const reader = response.body!.getReader()

  await runCommand(desk.app, commands['set-role'], [sam.email, 'customer'])
  expect((await page.closed).code).toBe(4401)
  await desk.ticket(ada.id, 'Not for a customer')
  let read = ''
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    read += new TextDecoder().decode(part.value)
  }
  expect(read).not.toContain('Not for a customer')
  expect((await desk.page('/', sam.browser)).status).toBe(200)
  expect((await desk.page(`/tickets/${id}`, sam.browser)).status).toBe(404)
  await desk.app.close()
})

test('a socket that was opened with a token ends with the token', async () => {
  const desk = await testHelpdesk()
  const ada = await desk.person()
  const { id } = await desk.ticket(ada.id)
  const agent = await connect(desk.app, `/tickets/${id}/live`, { headers: ada.agent })
  const own = await connect(desk.app, `/tickets/${id}/live`, { headers: ada.browser })
  await agent.next('state')
  await own.next('state')
  await desk.form('/agent-tokens/revoke', ada.browser)
  expect((await agent.closed).code).toBe(4401)
  await desk.form(`/tickets/${id}/comments`, ada.browser, { text: 'The browser goes on' })
  await own.next('comment')
  await desk.app.close()
})

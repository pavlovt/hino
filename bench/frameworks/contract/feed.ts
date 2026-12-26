// Server-sent events to many clients at once. The framework may write the fields of an event in any order,
// so the events are parsed as a browser does it, and not compared as text.
import assert from 'node:assert/strict'
import { type ClientRequest, get, type IncomingMessage } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import type { MeasuredServer } from '../../load/server.js'
import { connected } from './client.js'

const EVENTS = 3

interface Client {
  response: IncomingMessage
  text: string
}

function parse(text: string) {
  return text
    .split('\n\n')
    .slice(0, -1) // behind the last blank line is an event that has not all come
    .map((block) => {
      const field = (name: string) =>
        block
          .split('\n')
          .filter((line) => line.startsWith(`${name}:`))
          .map((line) => line.slice(name.length + 1).replace(/^ /, ''))
          .join('\n')
      return { id: field('id'), event: field('event'), data: field('data') }
    })
}

function open(url: string, requests: ClientRequest[]): Promise<Client> {
  return new Promise((resolve, reject) => {
    const request = get(
      `${url}/feed`,
      { agent: false, headers: { accept: 'text/event-stream' } },
      (response) => {
        const client = { response, text: '' }
        response.setEncoding('utf8').on('data', (chunk) => {
          client.text += chunk
        })
        response.on('error', () => {}) // it is closed below
        resolve(client)
      },
    )
    request.on('error', reject)
    requests.push(request)
  })
}

async function until(done: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 20_000
  while (!(await done())) {
    if (Date.now() > end) throw new Error(`Not within 20 seconds: ${what}`)
    await wait(20)
  }
}

export async function checkFeed(server: MeasuredServer, count: number): Promise<void> {
  const requests: ClientRequest[] = []
  const clients: Client[] = []
  try {
    // A hundred at a time: a server has a limit on connections that it has not accepted yet.
    while (clients.length < count) {
      const some = Math.min(100, count - clients.length)
      clients.push(
        ...(await Promise.all(
          Array.from({ length: some }, () => connected(() => open(server.url, requests))),
        )),
      )
    }
    assert.equal(await server.ask('readers'), count, 'clients that listen')
    const before = parse(clients[0]!.text).length
    assert.ok(before <= 1, 'an event before one was published')
    for (let event = 0; event < EVENTS; event++) assert.equal(await server.ask('publish'), count)
    await until(
      () => clients.every(({ text }) => parse(text).length >= 1 + EVENTS),
      `${count} clients with ${EVENTS} events each`,
    )
    for (const { response, text } of clients) {
      assert.equal(response.statusCode, 200)
      assert.match(response.headers['content-type'] ?? '', /^text\/event-stream(; ?charset=utf-8)?$/i)
      // Nest sends `private, no-cache, no-store` and more, and lets nobody change it.
      assert.match(response.headers['cache-control'] ?? '', /\bno-cache\b/)
      const [ready, ...events] = parse(text)
      assert.equal(ready!.event, 'ready')
      const first = Number(ready!.id)
      const expected = Array.from({ length: EVENTS }, (_, index) => {
        const id = first + index + 1
        return { id: String(id), event: 'price', data: JSON.stringify({ price: 100 + id }) }
      })
      assert.deepEqual(events, expected)
    }
  } finally {
    // Some say goodbye and most are cut off. A closed connection keeps its port for minutes, and with ten
    // variants Windows would have none left.
    requests.forEach((request, index) => {
      if (index % 20 === 0) request.destroy()
      else request.socket?.resetAndDestroy()
    })
  }
  // A client that left must not stay in the server's memory.
  await until(async () => (await server.ask('readers')) === 0, 'the server notices that all clients left')
}

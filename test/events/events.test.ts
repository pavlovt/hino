import { describe, expect, test } from 'vitest'
import { createEvent, EventBus, events, OnEvent } from '../../src/events/index.js'
import { Controller, createApp, Injectable, inject, type LogFields, Logger, Post } from '../../src/index.js'

class MemoryLogger extends Logger {
  errors: Array<{ message: string; fields?: LogFields }> = []
  debug() {}
  info() {}
  warn() {}
  error(message: string, fields?: LogFields) {
    this.errors.push({ message, fields })
  }
}

const UserCreated = createEvent<{ id: number; email: string }>('user.created')
const CacheCleared = createEvent('cache.cleared')

describe('events', () => {
  test('listeners on providers receive typed payloads; emit waits for them', async () => {
    const log: string[] = []
    @Injectable()
    class Mailer {
      @OnEvent(UserCreated)
      async welcome(user: { id: number; email: string }) {
        await Promise.resolve()
        log.push(`welcome ${user.email}`)
      }

      @OnEvent(CacheCleared)
      @OnEvent('legacy.cleared')
      cleared() {
        log.push('cleared')
      }
    }
    @Injectable()
    class Audit {
      @OnEvent(UserCreated)
      record(user: { id: number }) {
        log.push(`audit ${user.id}`)
      }
    }
    @Controller('users')
    class Users {
      private bus = inject(EventBus)

      @Post()
      async create() {
        await this.bus.emit(UserCreated, { id: 7, email: 'ada@example.com' })
        return { id: 7 }
      }
    }
    const app = await createApp({
      plugins: [events()],
      controllers: [Users],
      providers: [Mailer, Audit],
      logger: false,
    })
    expect((await app.request('/users', { method: 'POST' })).status).toBe(201)
    expect(log.sort()).toEqual(['audit 7', 'welcome ada@example.com'])

    const bus = app.get(EventBus)
    await bus.emit(CacheCleared)
    await bus.emit('legacy.cleared')
    await bus.emit('nobody.listens')
    expect(log.filter((entry) => entry === 'cleared')).toHaveLength(2)
  })

  test('a failing listener is logged and does not break the others or the emitter', async () => {
    const logger = new MemoryLogger()
    const seen: number[] = []
    @Injectable()
    class Listeners {
      @OnEvent(UserCreated)
      broken() {
        throw new Error('listener bug')
      }

      @OnEvent(UserCreated)
      fine(user: { id: number }) {
        seen.push(user.id)
      }
    }
    const app = await createApp({ plugins: [events()], providers: [Listeners], logger })
    await expect(app.get(EventBus).emit(UserCreated, { id: 1, email: 'a@b.c' })).resolves.toBeUndefined()
    expect(seen).toEqual([1])
    expect(logger.errors).toMatchObject([
      { message: 'Event listener failed', fields: { event: 'user.created' } },
    ])
  })

  test('on() returns an unsubscribe function, and close waits for running listeners', async () => {
    const app = await createApp({ plugins: [events()], logger: false })
    const bus = app.get(EventBus)
    let calls = 0
    const off = bus.on(CacheCleared, () => void calls++)
    await bus.emit(CacheCleared)
    off()
    await bus.emit(CacheCleared)
    expect(calls).toBe(1)

    let finished = false
    bus.on('slow', async () => {
      await new Promise((done) => setTimeout(done, 50))
      finished = true
    })
    void bus.emit('slow')
    await app.close()
    expect(finished).toBe(true)
  })
})

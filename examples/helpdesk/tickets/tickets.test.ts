import { ne } from 'drizzle-orm'
import { Scheduler } from 'hinojs/schedule'
import { Storage } from 'hinojs/storage'
import { expect, test, vi } from 'vitest'
import { tickets } from '../schema.js'
import { testHelpdesk } from '../testing.js'
import { AttachmentService } from './attachments.service.js'
import { TicketService } from './tickets.service.js'

test('a file goes with a comment, and comes back to be saved', async () => {
  const desk = await testHelpdesk()
  const [ada, bob] = [await desk.person(), await desk.person()]
  const { id } = await desk.ticket(ada.id)
  const other = await desk.ticket(bob.id)
  const file = new File(['<script>alert(1)</script>'], 'Bericht "ä".html', { type: 'text/html' })
  const sent = await desk.form(`/tickets/${id}/comments`, ada.browser, { text: 'See the file', files: file })
  expect(sent.status).toBe(303)

  const whole = await desk.app.get(TicketService).whole(id)
  const kept = whole!.comments.at(-1)!.attachments[0]!
  expect(kept).toMatchObject({ name: 'Bericht "ä".html', size: 25 })
  const download = await desk.app.request(`/tickets/${id}/files/${kept.id}`, { headers: ada.browser })
  expect(await download.text()).toBe('<script>alert(1)</script>')
  expect(download.headers.get('content-type')).toBe('application/octet-stream')
  expect(download.headers.get('content-disposition')).toMatch(/^attachment; /)

  // Bob has a ticket of his own, and asks for the file of Ada through it.
  const through = await desk.app.request(`/tickets/${other.id}/files/${kept.id}`, { headers: bob.browser })
  expect(through.status).toBe(404)
  await desk.app.close()
})

test('a comment that is refused leaves no file', async () => {
  const desk = await testHelpdesk()
  const ada = await desk.person()
  const { id } = await desk.ticket(ada.id)
  await desk.form(`/tickets/${id}/close`, ada.browser)
  const keys: string[] = []
  const attachments = desk.app.get(AttachmentService)
  const work = async (kept: { key: string }[]) => {
    keys.push(...kept.map(({ key }) => key))
    throw new Error('The ticket is closed')
  }
  await expect(attachments.keep([new File(['x'], 'x.txt')], work)).rejects.toThrow('closed')
  expect(await attachments.open(keys[0]!)).toBeUndefined()

  const files = desk.app.get(Storage)
  const stored = vi.spyOn(files, 'put')
  const late = await desk.form(`/tickets/${id}/comments`, ada.browser, {
    text: 'One more thing',
    files: new File(['late'], 'late.txt'),
  })
  expect(late.status).toBe(409)
  // It was stored, since that comes before the transaction, and it is gone again.
  expect(stored).toHaveBeenCalledTimes(1)
  expect(await files.get(stored.mock.calls[0]![0])).toBeUndefined()
  await desk.app.close()
})

test('the job closes what the staff answered and nobody wrote in for two weeks, in the language of the customer', async () => {
  const desk = await testHelpdesk()
  const ada = await desk.person({ language: 'de' })
  const sam = await desk.person({ role: 'staff' })
  const [old, fresh] = [await desk.ticket(ada.id), await desk.ticket(ada.id)]
  const [unanswered, askedAgain] = [await desk.ticket(ada.id), await desk.ticket(ada.id)]
  const service = desk.app.get(TicketService)
  for (const { id } of [old, fresh, askedAgain])
    await service.comment(id, { userId: sam.id, text: 'Try this' })
  await service.comment(askedAgain.id, { userId: ada.id, text: 'It did not help' })
  const updatedAt = new Date(Date.now() - 15 * 86_400_000)
  await desk.db.update(tickets).set({ updatedAt }).where(ne(tickets.id, fresh.id))

  await desk.app.get(Scheduler).run('StaleTickets.close')
  // Those wait for the staff, not for the customer.
  expect((await service.whole(unanswered.id))?.status).toBe('open')
  expect((await service.whole(askedAgain.id))?.status).toBe('open')
  const closed = await service.whole(old.id)
  expect(closed?.status).toBe('closed')
  expect(closed?.comments.at(-1)).toMatchObject({ author: null, text: expect.stringContaining('14 Tage') })
  expect((await service.whole(fresh.id))?.status).toBe('open')
  // The page has a comment without an author.
  expect((await desk.page(`/tickets/${old.id}`, ada.browser)).html).toContain('This ticket is closed.')
  await desk.app.close()
})

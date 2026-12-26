// Live updates with what every browser has. The pages work without it: it only adds what came in since.
const find = (selector) => document.querySelector(selector)
const show = (selector) => find(selector)?.removeAttribute('hidden')

// The server does not know where the reader is, and writes the times in UTC.
const { lang } = document.documentElement
const local = (at) => new Date(at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })
for (const time of document.querySelectorAll('time')) time.textContent = local(time.dateTime)

const ticket = find('[data-ticket]')
if (ticket) follow(ticket)
const feed = find('[data-feed]')
if (feed) watch(feed)

function follow({ dataset }) {
  const { ticket: id, status, last } = dataset
  let newest = Number(last)
  let quiet
  const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/tickets/${id}/live`)

  const on = {
    // After each connect. What was sent while there was no connection did not arrive.
    state: (now) => (now.status !== status || now.lastComment > newest) && show('[data-news]'),
    closed: () => show('[data-news]'),
    typing: () => {
      show('[data-typing]')
      clearTimeout(quiet)
      quiet = setTimeout(() => find('[data-typing]').setAttribute('hidden', ''), 3000)
    },
    comment: (comment) => {
      if (comment.id <= newest) return
      newest = comment.id
      dataset.last = newest
      find('[data-comments]').append(entry(id, comment))
    },
  }
  socket.onmessage = (message) => {
    const { event, data } = JSON.parse(message.data)
    on[event]?.(data)
  }
  // 4400 to 4499: signed out, for example. The server does not want this page to come back.
  socket.onclose = ({ code }) => {
    if (code < 4400 || code > 4499) setTimeout(() => follow({ dataset }), 2000 + Math.random() * 3000)
  }

  let told = 0
  const field = find('textarea')
  if (!field) return
  field.oninput = () => {
    if (socket.readyState !== WebSocket.OPEN || Date.now() - told < 2000) return
    told = Date.now()
    socket.send(JSON.stringify({ event: 'typing' }))
  }
}

/** With textContent and never innerHTML: what somebody else wrote is text. */
function entry(ticketId, { author, text, at, attachments }) {
  const add = (parent, name, content) => {
    const child = document.createElement(name)
    child.textContent = content
    parent.append(child)
    return child
  }
  const item = document.createElement('li')
  item.className = 'comment'
  add(item, 'small', `${author ?? ''} · ${local(at)}`)
  add(item, 'p', text)
  for (const { id, name } of attachments) add(item, 'a', name).href = `/tickets/${ticketId}/files/${id}`
  return item
}

function watch({ dataset }) {
  const source = new EventSource(`/api/feed?lastEventId=${encodeURIComponent(dataset.feed)}`)
  source.onmessage = () => show('[data-news]')
  source.onerror = () => {
    // While it is CONNECTING the browser tries again by itself. CLOSED is a refusal: events were missed,
    // or the session has ended. The page knows both.
    if (source.readyState === EventSource.CLOSED) setTimeout(() => location.reload(), 5000)
  }
}

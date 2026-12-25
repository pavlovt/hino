/** A page that uses the chat with the browser's own `WebSocket`. A bundled front end would use `hinojs/client`. */
export const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Chat</title>
<form id="form"><input id="text" placeholder="Your name, a to z" autocomplete="off"> <button>Send</button></form>
<ul id="lines"></ul>
<script type="module">
const line = (text) => {
  const item = document.createElement('li')
  item.textContent = text
  document.querySelector('#lines').append(item)
}
let socket
form.onsubmit = async (event) => {
  event.preventDefault()
  const value = text.value
  text.value = ''
  if (socket) return socket.send(JSON.stringify({ event: 'say', data: { text: value } }))
  const answer = await fetch('/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: value }),
  })
  if (!answer.ok) return line('A name is 1 to 20 letters, a to z')
  // The cookie goes with the handshake by itself.
  socket = new WebSocket(location.origin.replace(/^http/, 'ws') + '/chat/lobby')
  socket.onopen = () => line('You are in the lobby')
  socket.onclose = ({ code }) => { socket = undefined; line('Closed: ' + code) }
  socket.onmessage = (message) => {
    const { event, data } = JSON.parse(message.data)
    if (event === 'said') line(data.from + ': ' + data.text)
    if (event === 'joined' || event === 'left') line(data.name + ' ' + event)
    if (event === 'error') line(data.detail ?? data.title)
  }
}
</script>
</html>`

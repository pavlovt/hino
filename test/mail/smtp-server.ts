import { createServer, type Socket } from 'node:net'

/** A mail as the little server below took it. */
export interface Received {
  from: string
  to: string[]
  data: string
}

/**
 * An SMTP server for the tests, on this machine only, without TLS. `reply` changes what it
 * answers to a command.
 */
export async function smtpServer(reply: (command: string) => string | undefined = () => undefined) {
  const received: Received[] = []
  const commands: string[] = []
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    let buffer = ''
    let data: Received | undefined
    let inData = false
    const say = (line: string) => socket.write(`${line}\r\n`)
    say('220 test')
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n')
          if (end < 0) return
          data!.data = buffer.slice(0, end)
          buffer = buffer.slice(end + 5)
          inData = false
          const answer = reply('END') ?? '250 queued'
          if (answer.startsWith('250')) received.push(data!)
          say(answer)
          continue
        }
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const command = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        commands.push(command)
        const own = reply(command)
        const verb = command.slice(0, 4).toUpperCase()
        if (own) say(own)
        else if (verb === 'EHLO') say('250-test\r\n250 AUTH PLAIN')
        else if (verb === 'AUTH') say('235 ok')
        else if (verb === 'STAR') say('502 no TLS here')
        else if (verb === 'QUIT') socket.end('221 bye\r\n')
        else say(verb === 'DATA' ? '354 go on' : '250 ok')
        if (own) continue
        if (verb === 'MAIL') data = { from: command, to: [], data: '' }
        if (verb === 'RCPT') data!.to.push(command)
        if (verb === 'DATA') inData = true
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  return {
    received,
    commands,
    port,
    open: () => sockets.size,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      }),
  }
}

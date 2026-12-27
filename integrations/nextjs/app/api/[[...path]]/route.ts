// Every request under /api goes to Hino, better-auth's routes included.
import { tracker } from 'tracker-api'

const handler = async (request: Request) => (await tracker()).fetch(request)

export { handler as DELETE, handler as GET, handler as PATCH, handler as POST, handler as PUT }

import type { IncomingMessage, ServerResponse } from 'node:http'

import { handleMe } from '../server/auth'

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  await handleMe(req, res)
}

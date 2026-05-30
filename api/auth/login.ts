import type { IncomingMessage, ServerResponse } from 'node:http'

import { handleLogin } from '../../server/routes'

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  await handleLogin(req, res)
}

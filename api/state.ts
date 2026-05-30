import type { IncomingMessage, ServerResponse } from 'node:http'

import { handleState } from '../server/routes'

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  await handleState(req, res)
}

import type { IncomingMessage, ServerResponse } from 'node:http'

import { handleHealth } from '../server/routes'

export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  await handleHealth(_req, res)
}

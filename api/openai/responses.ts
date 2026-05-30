import type { IncomingMessage, ServerResponse } from 'node:http'

import { handleOpenAiResponse } from '../../server/routes'

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  await handleOpenAiResponse(req, res)
}

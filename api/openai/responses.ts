import type { IncomingMessage, ServerResponse } from 'node:http'

import { handleCodexResponse } from '../../server/codex'

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  await handleCodexResponse(req, res)
}

import type { IncomingMessage, ServerResponse } from 'node:http'

import { handleLogout } from '../../server/auth'

export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  await handleLogout(_req, res)
}

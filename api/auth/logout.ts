import type { IncomingMessage, ServerResponse } from 'node:http'

import { handleLogout } from '../../server/routes'

export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  await handleLogout(_req, res)
}

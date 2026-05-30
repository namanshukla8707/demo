import type { IncomingMessage, ServerResponse } from 'node:http'

function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  sendJson(res, 200, { ok: true })
}

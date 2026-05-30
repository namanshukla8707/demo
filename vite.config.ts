import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

import { handleCodexResponse } from './server/codex'
import { handleHealth, handleLogin, handleLogout, handleMe, handleState } from './server/auth'

function codexStudioApiPlugin(): Plugin {
  return {
    name: 'codex-studio-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = req.url?.split('?')[0] ?? ''

        try {
          if (req.method === 'GET' && pathname === '/api/health') {
            await handleHealth(req, res)
            return
          }

          if (req.method === 'POST' && pathname === '/api/auth/login') {
            await handleLogin(req, res)
            return
          }

          if (req.method === 'POST' && pathname === '/api/auth/logout') {
            await handleLogout(req, res)
            return
          }

          if (req.method === 'GET' && pathname === '/api/me') {
            await handleMe(req, res)
            return
          }

          if ((req.method === 'GET' || req.method === 'PUT') && pathname === '/api/state') {
            await handleState(req, res)
            return
          }

          if (
            req.method === 'POST' &&
            (pathname === '/api/codex/responses' || pathname === '/api/openai/responses')
          ) {
            await handleCodexResponse(req, res)
            return
          }
        } catch (error) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(
            JSON.stringify({
              error: error instanceof Error ? error.message : 'Dev API request failed.',
            }),
          )
          return
        }

        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), codexStudioApiPlugin()],
})

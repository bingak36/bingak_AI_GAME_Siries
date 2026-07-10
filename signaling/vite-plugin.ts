import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { closeRoom, createRoom, getRoom, getSignals, postSignal } from '../api/_signaling/handlers.js'
import { MemoryStore } from '../api/_signaling/memory-store.js'

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => {
      data += chunk
      if (data.length > 512_000) {
        reject(new Error('body too large'))
        req.destroy()
      }
    })
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {})
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function tokenFrom(req: IncomingMessage): string | undefined {
  const value = req.headers['x-bingak-signal-token']
  return Array.isArray(value) ? value[0] : value
}

/** 개발 서버의 API를 프로덕션 핸들러와 같은 인증 규칙으로 제공한다. */
export function devSignalingPlugin(): Plugin {
  const store = new MemoryStore()
  return {
    name: 'dev-signaling',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (!url.pathname.startsWith('/api/')) return next()
        try {
          if (url.pathname === '/api/room' && req.method === 'POST') {
            const result = await createRoom(store)
            return send(res, result.status, result.body)
          }
          if (url.pathname === '/api/room' && req.method === 'GET') {
            const result = await getRoom(store, url.searchParams.get('code'))
            return send(res, result.status, result.body)
          }
          if (url.pathname === '/api/room' && req.method === 'DELETE') {
            const result = await closeRoom(store, url.searchParams.get('code'), tokenFrom(req))
            return send(res, result.status, result.body)
          }
          if (url.pathname === '/api/signal' && req.method === 'POST') {
            const result = await postSignal(store, await readBody(req), tokenFrom(req))
            return send(res, result.status, result.body)
          }
          if (url.pathname === '/api/signal' && req.method === 'GET') {
            const result = await getSignals(
              store,
              url.searchParams.get('code'),
              url.searchParams.get('for'),
              tokenFrom(req),
            )
            return send(res, result.status, result.body)
          }
          return send(res, 404, { error: 'NOT_FOUND' })
        } catch {
          return send(res, 400, { error: 'BAD_REQUEST' })
        }
      })
    },
  }
}
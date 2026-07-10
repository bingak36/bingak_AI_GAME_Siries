import type { VercelRequest, VercelResponse } from '@vercel/node'
import { closeRoom, createRoom, getRoom } from './_signaling/handlers.js'
import { getServerStore, SignalingConfigurationError } from './_signaling/server-store.js'

function tokenFrom(req: VercelRequest): string | undefined {
  const value = req.headers['x-bingak-signal-token']
  return Array.isArray(value) ? value[0] : value
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const store = getServerStore()
    if (req.method === 'POST') {
      const result = await createRoom(store)
      return res.status(result.status).json(result.body)
    }
    if (req.method === 'GET') {
      const result = await getRoom(store, req.query.code)
      return res.status(result.status).json(result.body)
    }
    if (req.method === 'DELETE') {
      const result = await closeRoom(store, req.query.code, tokenFrom(req))
      return res.status(result.status).json(result.body)
    }
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' })
  } catch (error) {
    console.error('[api/room]', error)
    const status = error instanceof SignalingConfigurationError ? 503 : 500
    return res.status(status).json({ error: status === 503 ? 'SIGNALING_UNAVAILABLE' : 'INTERNAL_ERROR' })
  }
}
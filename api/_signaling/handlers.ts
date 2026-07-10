import { randomBytes } from 'node:crypto'
import type { RoomRecord, SignalMessage, SignalStore } from './types.js'

export interface HandlerResult {
  status: number
  body: unknown
}

const HOST_ID = 'host'
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 6
const CODE_RE = /^[A-Z2-9]{6}$/
const PEER_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/
const MAX_SDP_LENGTH = 200_000

function randomCode(): string {
  const bytes = randomBytes(CODE_LENGTH)
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('')
}

function randomToken(): string {
  return randomBytes(32).toString('base64url')
}

function publicRoom(room: RoomRecord) {
  return { code: room.code, status: room.status, createdAt: room.createdAt }
}

function validToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_RE.test(token)
}

function hasHostAccess(room: RoomRecord, token: unknown): boolean {
  return validToken(token) && room.hostToken === token
}

export function normalizeCode(code: unknown): string | null {
  if (typeof code !== 'string') return null
  const upper = code.trim().toUpperCase()
  return CODE_RE.test(upper) ? upper : null
}

export async function createRoom(store: SignalStore): Promise<HandlerResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const room: RoomRecord = {
      code: randomCode(),
      hostToken: randomToken(),
      status: 'open',
      createdAt: Date.now(),
    }
    if (!(await store.createRoom(room))) continue
    return { status: 201, body: { room: publicRoom(room), hostToken: room.hostToken } }
  }
  return { status: 503, body: { error: 'ROOM_CODE_EXHAUSTED' } }
}

export async function getRoom(
  store: SignalStore,
  rawCode: unknown,
): Promise<HandlerResult> {
  const code = normalizeCode(rawCode)
  if (!code) return { status: 400, body: { error: 'INVALID_CODE' } }
  const room = await store.getRoom(code)
  if (!room) return { status: 404, body: { error: 'ROOM_NOT_FOUND' } }
  if (room.status !== 'open') return { status: 410, body: { error: 'ROOM_CLOSED' } }
  return { status: 200, body: { room: publicRoom(room) } }
}

export async function closeRoom(
  store: SignalStore,
  rawCode: unknown,
  token: unknown,
): Promise<HandlerResult> {
  const code = normalizeCode(rawCode)
  if (!code) return { status: 400, body: { error: 'INVALID_CODE' } }
  const room = await store.getRoom(code)
  if (!room) return { status: 404, body: { error: 'ROOM_NOT_FOUND' } }
  if (!hasHostAccess(room, token)) return { status: 403, body: { error: 'UNAUTHORIZED' } }
  await store.closeRoom(code)
  return { status: 200, body: { ok: true } }
}

export async function postSignal(
  store: SignalStore,
  rawBody: unknown,
  token: unknown,
): Promise<HandlerResult> {
  const body = rawBody as Partial<SignalMessage> & { code?: unknown }
  const code = normalizeCode(body?.code)
  if (!code) return { status: 400, body: { error: 'INVALID_CODE' } }
  if (
    typeof body.from !== 'string' ||
    !PEER_ID_RE.test(body.from) ||
    typeof body.to !== 'string' ||
    !PEER_ID_RE.test(body.to) ||
    (body.kind !== 'offer' && body.kind !== 'answer') ||
    typeof body.sdp !== 'string' ||
    body.sdp.length === 0 ||
    body.sdp.length > MAX_SDP_LENGTH ||
    !validToken(token)
  ) {
    return { status: 400, body: { error: 'INVALID_SIGNAL' } }
  }

  const room = await store.getRoom(code)
  if (!room) return { status: 404, body: { error: 'ROOM_NOT_FOUND' } }
  if (room.status !== 'open') return { status: 410, body: { error: 'ROOM_CLOSED' } }

  if (body.from === HOST_ID) {
    // answer는 방장 전용 토큰으로만 보낼 수 있다. 수신자는 자신의 피어 토큰으로만 꺼낼 수 있다.
    if (body.kind !== 'answer' || !hasHostAccess(room, token)) {
      return { status: 403, body: { error: 'UNAUTHORIZED' } }
    }
  } else {
    if (body.to !== HOST_ID || body.kind !== 'offer') {
      return { status: 400, body: { error: 'INVALID_SIGNAL_DIRECTION' } }
    }
    if (!(await store.registerGuestToken(code, body.from, token))) {
      return { status: 403, body: { error: 'UNAUTHORIZED' } }
    }
  }

  const msg: SignalMessage = {
    from: body.from,
    to: body.to,
    kind: body.kind,
    sdp: body.sdp,
    ts: Date.now(),
  }
  await store.pushSignal(code, msg)
  return { status: 200, body: { ok: true } }
}

export async function getSignals(
  store: SignalStore,
  rawCode: unknown,
  rawFor: unknown,
  token: unknown,
): Promise<HandlerResult> {
  const code = normalizeCode(rawCode)
  if (!code) return { status: 400, body: { error: 'INVALID_CODE' } }
  if (typeof rawFor !== 'string' || !PEER_ID_RE.test(rawFor) || !validToken(token)) {
    return { status: 400, body: { error: 'INVALID_SIGNAL_REQUEST' } }
  }
  const room = await store.getRoom(code)
  if (!room) return { status: 404, body: { error: 'ROOM_NOT_FOUND' } }
  if (room.status !== 'open') return { status: 410, body: { error: 'ROOM_CLOSED' } }

  const authorized =
    rawFor === HOST_ID
      ? hasHostAccess(room, token)
      : await store.isGuestTokenValid(code, rawFor, token)
  if (!authorized) return { status: 403, body: { error: 'UNAUTHORIZED' } }

  const messages = await store.popSignals(code, rawFor)
  return { status: 200, body: { messages } }
}
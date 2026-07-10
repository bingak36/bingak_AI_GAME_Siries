// 시그널링 REST API 클라이언트.
// 개발은 Vite 플러그인, 프로덕션은 Vercel 함수가 동일한 인증 규칙으로 응답한다.

export interface WireSignal {
  from: string
  to: string
  kind: 'offer' | 'answer'
  sdp: string
  ts: number
}

export interface CreatedRoom {
  code: string
  hostToken: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  const body = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new SignalingError(body.error ?? `HTTP_${res.status}`, res.status)
  return body
}

function authHeaders(token: string): HeadersInit {
  return { 'X-Bingak-Signal-Token': token }
}

export class SignalingError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code)
  }
}

export async function apiCreateRoom(): Promise<CreatedRoom> {
  const body = await request<{ room: { code: string }; hostToken: string }>('/api/room', {
    method: 'POST',
  })
  return { code: body.room.code, hostToken: body.hostToken }
}

export async function apiCloseRoom(code: string, hostToken: string): Promise<void> {
  await request(`/api/room?code=${encodeURIComponent(code)}`, {
    method: 'DELETE',
    headers: authHeaders(hostToken),
    keepalive: true,
  })
}

export async function apiRoomStatus(code: string): Promise<'open' | 'not_found' | 'closed'> {
  try {
    await request(`/api/room?code=${encodeURIComponent(code)}`)
    return 'open'
  } catch (error) {
    if (error instanceof SignalingError && error.status === 404) return 'not_found'
    if (error instanceof SignalingError && error.status === 410) return 'closed'
    throw error
  }
}

export async function apiSendSignal(
  code: string,
  token: string,
  msg: Omit<WireSignal, 'ts'>,
): Promise<void> {
  await request('/api/signal', {
    method: 'POST',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, ...msg }),
  })
}

export async function apiPollSignals(
  code: string,
  forId: string,
  token: string,
): Promise<WireSignal[]> {
  const body = await request<{ messages: WireSignal[] }>(
    `/api/signal?code=${encodeURIComponent(code)}&for=${encodeURIComponent(forId)}`,
    { headers: authHeaders(token) },
  )
  return body.messages ?? []
}
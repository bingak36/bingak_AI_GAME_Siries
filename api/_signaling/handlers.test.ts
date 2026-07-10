import { describe, expect, it } from 'vitest'
import { closeRoom, createRoom, getRoom, getSignals, postSignal } from './handlers.js'
import { MemoryStore } from './memory-store.js'

describe('시그널링 인증과 방 수명', () => {
  it('호스트 큐와 게스트 답변 큐를 각 토큰으로만 읽게 한다', async () => {
    const store = new MemoryStore()
    const created = await createRoom(store)
    const body = created.body as { room: { code: string }; hostToken: string }
    const code = body.room.code
    const guestToken = 'g'.repeat(32)

    expect((body.room as Record<string, unknown>).hostToken).toBeUndefined()
    expect(
      (await postSignal(store, { code, from: 'guest-1', to: 'host', kind: 'offer', sdp: 'v=0' }, guestToken)).status,
    ).toBe(200)
    expect((await getSignals(store, code, 'host', 'x'.repeat(32))).status).toBe(403)
    expect((await getSignals(store, code, 'host', body.hostToken)).body).toMatchObject({
      messages: [{ from: 'guest-1', kind: 'offer' }],
    })

    expect(
      (await postSignal(store, { code, from: 'host', to: 'guest-1', kind: 'answer', sdp: 'v=0' }, body.hostToken)).status,
    ).toBe(200)
    expect((await getSignals(store, code, 'guest-1', 'x'.repeat(32))).status).toBe(403)
    expect((await getSignals(store, code, 'guest-1', guestToken)).body).toMatchObject({
      messages: [{ from: 'host', kind: 'answer' }],
    })
  })

  it('호스트가 닫은 방은 즉시 재입장을 거부한다', async () => {
    const store = new MemoryStore()
    const created = await createRoom(store)
    const body = created.body as { room: { code: string }; hostToken: string }
    expect((await closeRoom(store, body.room.code, body.hostToken)).status).toBe(200)
    expect((await getRoom(store, body.room.code)).status).toBe(410)
  })
})
import {
  ROOM_TTL_SECONDS,
  SIGNAL_TTL_SECONDS,
  type RoomRecord,
  type SignalMessage,
  type SignalStore,
} from './types.js'

interface Expiring<T> {
  value: T
  expiresAt: number
}

/** 로컬 개발 서버에서만 사용하는 인메모리 시그널링 저장소. */
export class MemoryStore implements SignalStore {
  private rooms = new Map<string, Expiring<RoomRecord>>()
  private signals = new Map<string, Expiring<SignalMessage[]>>()
  private guestTokens = new Map<string, Expiring<string>>()

  private sweep() {
    const now = Date.now()
    for (const [k, v] of this.rooms) if (v.expiresAt < now) this.rooms.delete(k)
    for (const [k, v] of this.signals) if (v.expiresAt < now) this.signals.delete(k)
    for (const [k, v] of this.guestTokens) if (v.expiresAt < now) this.guestTokens.delete(k)
  }

  async createRoom(room: RoomRecord): Promise<boolean> {
    this.sweep()
    if (this.rooms.has(room.code)) return false
    this.rooms.set(room.code, {
      value: room,
      expiresAt: Date.now() + ROOM_TTL_SECONDS * 1000,
    })
    return true
  }

  async getRoom(code: string): Promise<RoomRecord | null> {
    this.sweep()
    return this.rooms.get(code)?.value ?? null
  }

  async closeRoom(code: string): Promise<void> {
    this.sweep()
    const entry = this.rooms.get(code)
    if (!entry) return
    entry.value = { ...entry.value, status: 'closed' }
    // 닫힌 방은 재입장을 빠르게 거부하되, 기존 게스트가 안내를 받을 시간을 둔다.
    entry.expiresAt = Date.now() + 5 * 60 * 1000
  }

  async registerGuestToken(code: string, peerId: string, token: string): Promise<boolean> {
    this.sweep()
    const key = `${code}:${peerId}`
    const existing = this.guestTokens.get(key)
    if (existing) return existing.value === token
    this.guestTokens.set(key, {
      value: token,
      expiresAt: Date.now() + ROOM_TTL_SECONDS * 1000,
    })
    return true
  }

  async isGuestTokenValid(code: string, peerId: string, token: string): Promise<boolean> {
    this.sweep()
    return this.guestTokens.get(`${code}:${peerId}`)?.value === token
  }

  async pushSignal(code: string, msg: SignalMessage): Promise<void> {
    this.sweep()
    const key = `${code}:${msg.to}`
    const entry = this.signals.get(key)
    if (entry) {
      entry.value.push(msg)
      entry.expiresAt = Date.now() + SIGNAL_TTL_SECONDS * 1000
      return
    }
    this.signals.set(key, {
      value: [msg],
      expiresAt: Date.now() + SIGNAL_TTL_SECONDS * 1000,
    })
  }

  async popSignals(code: string, to: string): Promise<SignalMessage[]> {
    this.sweep()
    const key = `${code}:${to}`
    const entry = this.signals.get(key)
    if (!entry) return []
    this.signals.delete(key)
    return entry.value
  }
}
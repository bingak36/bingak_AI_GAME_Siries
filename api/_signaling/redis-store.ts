import { Redis } from '@upstash/redis'
import {
  ROOM_TTL_SECONDS,
  SIGNAL_TTL_SECONDS,
  type RoomRecord,
  type SignalMessage,
  type SignalStore,
} from './types.js'

const CLOSED_ROOM_TTL_SECONDS = 5 * 60

function parse<T>(raw: unknown): T {
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as T
}

export class RedisStore implements SignalStore {
  private redis: Redis

  constructor() {
    this.redis = Redis.fromEnv()
  }

  async createRoom(room: RoomRecord): Promise<boolean> {
    const result = await this.redis.set(`room:${room.code}`, JSON.stringify(room), {
      ex: ROOM_TTL_SECONDS,
      nx: true,
    })
    return !!result
  }

  async getRoom(code: string): Promise<RoomRecord | null> {
    const raw = await this.redis.get(`room:${code}`)
    if (raw === null || raw === undefined) return null
    return parse<RoomRecord>(raw)
  }

  async closeRoom(code: string): Promise<void> {
    const room = await this.getRoom(code)
    if (!room) return
    await this.redis.set(`room:${code}`, JSON.stringify({ ...room, status: 'closed' }), {
      ex: CLOSED_ROOM_TTL_SECONDS,
    })
  }

  async registerGuestToken(code: string, peerId: string, token: string): Promise<boolean> {
    const key = `signal-peer:${code}:${peerId}`
    const created = await this.redis.set(key, token, { ex: ROOM_TTL_SECONDS, nx: true })
    if (created) return true
    return (await this.redis.get<string>(key)) === token
  }

  async isGuestTokenValid(code: string, peerId: string, token: string): Promise<boolean> {
    return (await this.redis.get<string>(`signal-peer:${code}:${peerId}`)) === token
  }

  async pushSignal(code: string, msg: SignalMessage): Promise<void> {
    const key = `signal:${code}:${msg.to}`
    await this.redis.rpush(key, JSON.stringify(msg))
    await this.redis.expire(key, SIGNAL_TTL_SECONDS)
  }

  async popSignals(code: string, to: string): Promise<SignalMessage[]> {
    const key = `signal:${code}:${to}`
    const items = await this.redis.lpop<unknown[]>(key, 50)
    if (!items) return []
    return items.map((item) => parse<SignalMessage>(item))
  }
}
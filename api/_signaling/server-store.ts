import { MemoryStore } from './memory-store.js'
import { RedisStore } from './redis-store.js'
import type { SignalStore } from './types.js'

export class SignalingConfigurationError extends Error {}

declare global {
  var __signalStore: SignalStore | undefined
}

/**
 * 프로덕션 Vercel에서는 Redis 없이 인메모리 폴백을 허용하지 않는다.
 * 서버리스 인스턴스별 메모리가 달라 연결이 무작위로 실패하는 배포를 차단한다.
 */
export function getServerStore(): SignalStore {
  if (globalThis.__signalStore) return globalThis.__signalStore
  const hasRedis =
    !!process.env.UPSTASH_REDIS_REST_URL && !!process.env.UPSTASH_REDIS_REST_TOKEN
  if (!hasRedis && (process.env.VERCEL === '1' || process.env.VERCEL_ENV)) {
    throw new SignalingConfigurationError(
      'UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required in production',
    )
  }
  if (!hasRedis) {
    console.warn('[signaling] Redis 미설정 — 로컬 인메모리 스토어 사용')
  }
  globalThis.__signalStore = hasRedis ? new RedisStore() : new MemoryStore()
  return globalThis.__signalStore
}
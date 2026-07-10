// GameRunner — 방장에서 엔진을 실행하고 뷰를 배포하는 게임 루프.

import type { RoomOptions } from '../net/protocol'
import type { EnginePlayer, GameEngine } from './types'

export interface RunnerOut {
  /** 공개 상태를 전원(방장 포함)에게 */
  pushPublic(state: unknown): void
  /** 개인 상태를 특정 플레이어에게 */
  pushPrivate(playerId: string, state: unknown): void
}

export class GameRunner {
  private state: unknown
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false

  constructor(
    readonly engine: GameEngine,
    readonly players: EnginePlayer[],
    options: RoomOptions,
    private out: RunnerOut,
  ) {
    this.state = engine.init(players, options)
  }

  start() {
    this.pushAll()
  }

  /** 인텐트 적용. 실패 시 에러 문자열 반환 */
  apply(playerId: string, intent: unknown): string | null {
    if (this.stopped) return 'GAME_STOPPED'
    let res
    try {
      res = this.engine.applyIntent(this.state, playerId, intent)
    } catch {
      return '잘못된 게임 요청입니다.'
    }
    if (!res.ok) return res.error
    this.state = res.state
    this.pushAll()
    return null
  }

  playerDisconnected(playerId: string) {
    if (this.stopped) return
    const next = this.engine.onPlayerDisconnect(this.state, playerId)
    if (next) {
      this.state = next
      this.pushAll()
    }
  }

  playerReconnected(playerId: string) {
    if (this.stopped || !this.engine.onPlayerReconnect) return
    const next = this.engine.onPlayerReconnect(this.state, playerId)
    if (next) {
      this.state = next
      this.pushAll()
    }
  }

  /** 재접속한 플레이어에게 현재 뷰 재전송 */
  pushViewsTo(playerId: string) {
    if (this.stopped) return
    this.out.pushPrivate(playerId, this.engine.privateView(this.state, playerId))
  }

  currentPublicView(): unknown {
    return this.engine.publicView(this.state)
  }

  private pushAll() {
    this.out.pushPublic(this.engine.publicView(this.state))
    for (const p of this.players) {
      this.out.pushPrivate(p.id, this.engine.privateView(this.state, p.id))
    }
    this.armTimer()
  }

  private armTimer() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const deadline = this.engine.getDeadline(this.state)
    if (deadline === null || this.stopped) return
    this.timer = setTimeout(
      () => {
        const auto = this.engine.timeoutIntent(this.state)
        if (auto) this.apply(auto.playerId, auto.intent)
      },
      Math.max(0, deadline - Date.now()) + 250,
    )
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}

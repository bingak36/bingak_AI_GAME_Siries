// 게임 엔진 공통 인터페이스 — 새 게임은 이 인터페이스만 구현하면 플랫폼에 올라간다.
// 엔진은 UI가 없는 순수 로직이며 방장 브라우저에서만 실행된다.

import type { GameType, RoomOptions } from '../net/protocol'

export interface EnginePlayer {
  id: string
  nickname: string
}

export type EngineResult<S> =
  | { ok: true; state: S }
  | { ok: false; error: string }

export interface GameEngine<S = unknown, I = unknown> {
  readonly type: GameType
  readonly minPlayers: number
  readonly maxPlayers: number

  init(players: EnginePlayer[], options: RoomOptions): S

  /** 인텐트 검증 + 적용. 실패 시 상태 불변 */
  applyIntent(state: S, playerId: string, intent: I): EngineResult<S>

  /** 전원에게 공개되는 상태 (은닉 정보 제외) */
  publicView(state: S): unknown

  /** 해당 플레이어에게만 보내는 상태 (홀 카드 등). 없으면 null */
  privateView(state: S, playerId: string): unknown | null

  /** 자동 진행이 필요한 시점 (epoch ms). 없으면 null */
  getDeadline(state: S): number | null

  /** getDeadline 시각 도달 시 적용할 인텐트 */
  timeoutIntent(state: S): { playerId: string; intent: I } | null

  /** 플레이어 연결 끊김 — 상태 변경이 필요하면 새 상태 반환 */
  onPlayerDisconnect(state: S, playerId: string): S | null

  /** 재접속한 플레이어를 엔진 상태에 반영한다. */
  onPlayerReconnect?(state: S, playerId: string): S | null
}

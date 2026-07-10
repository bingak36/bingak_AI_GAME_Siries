import type { PokerOptions } from '../../net/protocol'

export type PokerStreet = 'PREFLOP' | 'FLOP' | 'TURN' | 'RIVER'
export type PokerStage = PokerStreet | 'HAND_OVER'

export interface PokerPlayerState {
  id: string
  nickname: string
  chips: number
  /** 비공개 — privateView로만 본인에게 전달 */
  holeCards: string[]
  betThisStreet: number
  /** 이번 핸드 총 투입액 (사이드팟 계산의 근거) */
  totalContributed: number
  folded: boolean
  allIn: boolean
  /** 칩 소진으로 다음 핸드부터 제외 */
  out: boolean
  /** 이번 스트리트에서 (마지막 풀 레이즈 이후) 행동했는지 */
  actedThisStreet: boolean
}

export interface PotResult {
  amount: number
  winners: string[]
  /** 폴드 승리면 null */
  handName: string | null
}

export interface HandResult {
  pots: PotResult[]
  /** 쇼다운에서 공개된 카드 */
  reveals: { playerId: string; cards: string[]; handName: string }[]
  byFold: boolean
}

export interface PokerState {
  config: PokerOptions
  handNumber: number
  stage: PokerStage
  /** 비공개 — 앞에서부터 딜 */
  deck: string[]
  community: string[]
  /** 좌석 순서 고정 */
  players: PokerPlayerState[]
  buttonIndex: number
  actingIndex: number | null
  /** 이번 스트리트 최고 베팅액 (betThisStreet 기준) */
  currentBet: number
  /** 마지막 풀 레이즈 증가폭 — 최소 레이즈 = currentBet + lastFullRaise */
  lastFullRaise: number
  actionDeadline: number | null
  handOverAt: number | null
  handResult: HandResult | null
  gameOver: boolean
}

export type PokerIntent =
  | { type: 'FOLD' }
  | { type: 'CHECK' }
  | { type: 'CALL' }
  /** amount = 레이즈 후 총액 (이번 스트리트 기준, 기존 베팅 포함) */
  | { type: 'RAISE_TO'; amount: number }
  | { type: 'NEXT_HAND' }
  /** 방장 전용 (session-controller에서 발신자 검증) */
  | { type: 'REBUY'; playerId: string }

export interface PokerPublicPlayer {
  id: string
  nickname: string
  seat: number
  chips: number
  betThisStreet: number
  folded: boolean
  allIn: boolean
  out: boolean
  hasCards: boolean
}

export interface PokerPublicState {
  handNumber: number
  stage: PokerStage
  community: string[]
  players: PokerPublicPlayer[]
  buttonId: string | null
  actingId: string | null
  currentBet: number
  minRaiseTo: number
  pot: number
  actionDeadline: number | null
  handResult: HandResult | null
  gameOver: boolean
  config: PokerOptions
}

export interface PokerPrivateState {
  holeCards: string[]
}

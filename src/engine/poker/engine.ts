// 텍사스 홀덤 엔진.
// 좌석 배열은 고정, buttonIndex가 핸드마다 회전한다.
// 사이드팟은 totalContributed(핸드 총 투입액) 레벨로 계산한다.

import { validatePokerOptions, type RoomOptions } from '../../net/protocol'
import type { EnginePlayer, EngineResult, GameEngine } from '../../game/types'
import { newDeck } from './deck'
import { evaluateWinners } from './hand-eval'
import type {
  PokerIntent,
  PokerPlayerState,
  PokerPrivateState,
  PokerPublicState,
  PokerState,
  PotResult,
} from './types'

const HAND_OVER_AUTO_NEXT_MS = 8000

function err<S>(error: string): EngineResult<S> {
  return { ok: false, error }
}

function canAct(p: PokerPlayerState): boolean {
  return !p.folded && !p.allIn && !p.out
}

/** 폴드하지 않고 카드를 받은 플레이어 (팟 경쟁자) */
function contenders(state: PokerState): PokerPlayerState[] {
  return state.players.filter((p) => !p.folded && p.holeCards.length === 2)
}

function nextIndexNonOut(state: PokerState, from: number): number {
  const n = state.players.length
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n
    if (!state.players[i].out) return i
  }
  return from
}

function nextCanActAfter(state: PokerState, from: number): number {
  const n = state.players.length
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n
    if (canAct(state.players[i])) return i
  }
  return -1
}

function pay(p: PokerPlayerState, amount: number) {
  p.chips -= amount
  p.betThisStreet += amount
  p.totalContributed += amount
  if (p.chips === 0) p.allIn = true
}

function armDeadline(state: PokerState) {
  state.actionDeadline = Date.now() + state.config.actionTimeoutSec * 1000
}

/** 매칭되지 않은 최고 베팅 초과분을 베팅자에게 반환 */
function returnUncalled(state: PokerState) {
  let maxBet = 0
  let second = 0
  let maxIdx = -1
  state.players.forEach((p, i) => {
    if (p.betThisStreet > maxBet) {
      second = maxBet
      maxBet = p.betThisStreet
      maxIdx = i
    } else if (p.betThisStreet > second) {
      second = p.betThisStreet
    }
  })
  if (maxIdx >= 0 && maxBet > second) {
    const p = state.players[maxIdx]
    const refund = maxBet - second
    p.chips += refund
    p.betThisStreet -= refund
    p.totalContributed -= refund
    if (p.allIn && p.chips > 0) p.allIn = false
  }
}

function bettingClosed(state: PokerState): boolean {
  const actors = state.players.filter(canAct)
  if (actors.length === 0) return true
  if (actors.length === 1) {
    // 응답할 상대가 없으면 옵션(추가 레이즈)은 무의미 — 매칭됐다면 종료
    return actors[0].betThisStreet >= state.currentBet
  }
  return actors.every(
    (p) => p.actedThisStreet && p.betThisStreet === state.currentBet,
  )
}

function finishHand(state: PokerState) {
  for (const p of state.players) {
    if (p.chips === 0 && !p.out) p.out = true
  }
  state.gameOver = state.players.filter((p) => !p.out).length < 2
  state.stage = 'HAND_OVER'
  state.actingIndex = null
  state.actionDeadline = null
  state.handOverAt = Date.now()
}

function endByFold(state: PokerState, winner: PokerPlayerState) {
  returnUncalled(state)
  const total = state.players.reduce((s, p) => s + p.totalContributed, 0)
  winner.chips += total
  state.handResult = {
    pots: [{ amount: total, winners: [winner.id], handName: null }],
    reveals: [],
    byFold: true,
  }
  finishHand(state)
}

function dealCommunity(state: PokerState, count: number) {
  for (let i = 0; i < count; i++) {
    const card = state.deck.shift()
    if (card) state.community.push(card)
  }
}

function showdown(state: PokerState) {
  const live = contenders(state)
  if (live.length === 0) {
    finishHand(state)
    return
  }
  if (live.length === 1) {
    endByFold(state, live[0])
    return
  }

  // 사이드팟: 경쟁자 투입액 레벨별로 팟을 나눈다
  const levels = [...new Set(live.map((p) => p.totalContributed))].sort(
    (a, b) => a - b,
  )
  const rawPots: { amount: number; eligible: PokerPlayerState[] }[] = []
  let prev = 0
  for (const level of levels) {
    let amount = 0
    for (const p of state.players) {
      amount += Math.max(
        0,
        Math.min(p.totalContributed, level) - Math.min(p.totalContributed, prev),
      )
    }
    if (amount > 0) {
      rawPots.push({
        amount,
        eligible: live.filter((p) => p.totalContributed >= level),
      })
    }
    prev = level
  }
  // 폴드 플레이어가 최고 레벨 이상 투입한 잔여분은 마지막 팟에 합류
  const totalPot = state.players.reduce((s, p) => s + p.totalContributed, 0)
  const distributed = rawPots.reduce((s, p) => s + p.amount, 0)
  if (totalPot > distributed && rawPots.length > 0) {
    rawPots[rawPots.length - 1].amount += totalPot - distributed
  }

  const entries = live.map((p) => ({
    playerId: p.id,
    cards7: [...p.holeCards, ...state.community],
  }))
  const { names } = evaluateWinners(entries)

  // 홀수 칩은 버튼 왼쪽부터 가까운 승자 순으로 배분
  const n = state.players.length
  const seatOrder = (id: string) => {
    const idx = state.players.findIndex((p) => p.id === id)
    return (idx - state.buttonIndex - 1 + n) % n
  }

  const potResults: PotResult[] = []
  for (const pot of rawPots) {
    const eligibleIds = new Set(pot.eligible.map((p) => p.id))
    const res = evaluateWinners(entries.filter((e) => eligibleIds.has(e.playerId)))
    const winners = [...res.winners].sort((a, b) => seatOrder(a) - seatOrder(b))
    const share = Math.floor(pot.amount / winners.length)
    let remainder = pot.amount - share * winners.length
    for (const id of winners) {
      const p = state.players.find((pl) => pl.id === id)!
      p.chips += share + (remainder > 0 ? 1 : 0)
      if (remainder > 0) remainder--
    }
    potResults.push({
      amount: pot.amount,
      winners,
      handName: names.get(winners[0]) ?? null,
    })
  }

  state.handResult = {
    pots: potResults,
    reveals: live.map((p) => ({
      playerId: p.id,
      cards: p.holeCards,
      handName: names.get(p.id) ?? '',
    })),
    byFold: false,
  }
  finishHand(state)
}

function advanceStreet(state: PokerState) {
  for (const p of state.players) {
    p.betThisStreet = 0
    p.actedThisStreet = false
  }
  state.currentBet = 0
  state.lastFullRaise = state.config.bigBlind
  state.actingIndex = null
  state.actionDeadline = null

  if (state.stage === 'RIVER') {
    showdown(state)
    return
  }

  // 액션 가능 인원이 1명 이하면 남은 보드를 깔고 바로 쇼다운
  const actors = state.players.filter(canAct)
  if (actors.length <= 1) {
    dealCommunity(state, 5 - state.community.length)
    showdown(state)
    return
  }

  if (state.stage === 'PREFLOP') {
    dealCommunity(state, 3)
    state.stage = 'FLOP'
  } else if (state.stage === 'FLOP') {
    dealCommunity(state, 1)
    state.stage = 'TURN'
  } else if (state.stage === 'TURN') {
    dealCommunity(state, 1)
    state.stage = 'RIVER'
  }

  const first = nextCanActAfter(state, state.buttonIndex)
  if (first === -1) {
    advanceStreet(state)
    return
  }
  state.actingIndex = first
  armDeadline(state)
}

/** 액션(또는 블라인드 포스팅) 후 다음 차례/스트리트/쇼다운 결정 */
function settleAfterAction(state: PokerState) {
  const live = contenders(state)
  if (live.length === 1) {
    endByFold(state, live[0])
    return
  }
  if (bettingClosed(state)) {
    returnUncalled(state)
    advanceStreet(state)
    return
  }
  const next = nextCanActAfter(state, state.actingIndex ?? state.buttonIndex)
  if (next === -1) {
    returnUncalled(state)
    advanceStreet(state)
    return
  }
  state.actingIndex = next
  armDeadline(state)
}

function startHand(state: PokerState, makeDeck: () => string[]) {
  const alive = state.players.filter((p) => !p.out)
  if (alive.length < 2) {
    state.gameOver = true
    return
  }
  state.handNumber++
  state.stage = 'PREFLOP'
  state.community = []
  state.deck = makeDeck()
  state.handResult = null
  state.handOverAt = null
  state.currentBet = 0
  state.lastFullRaise = state.config.bigBlind

  for (const p of state.players) {
    p.betThisStreet = 0
    p.totalContributed = 0
    p.actedThisStreet = false
    p.allIn = false
    p.holeCards = []
    p.folded = p.out // out 플레이어는 폴드 상태로 두고 일괄 스킵
  }

  if (state.handNumber > 1) {
    state.buttonIndex = nextIndexNonOut(state, state.buttonIndex)
  }

  // 딜: 버튼 다음부터 시계방향으로 두 바퀴
  const n = state.players.length
  const order: number[] = []
  for (let k = 1; k <= n; k++) {
    const i = (state.buttonIndex + k) % n
    if (!state.players[i].out) order.push(i)
  }
  for (let round = 0; round < 2; round++) {
    for (const i of order) {
      const card = state.deck.shift()
      if (card) state.players[i].holeCards.push(card)
    }
  }

  // 블라인드 — 헤즈업은 버튼이 SB
  const headsUp = alive.length === 2
  const sbIdx = headsUp ? state.buttonIndex : nextIndexNonOut(state, state.buttonIndex)
  const bbIdx = nextIndexNonOut(state, sbIdx)
  pay(state.players[sbIdx], Math.min(state.config.smallBlind, state.players[sbIdx].chips))
  pay(state.players[bbIdx], Math.min(state.config.bigBlind, state.players[bbIdx].chips))
  state.currentBet = state.config.bigBlind

  // 첫 액터는 BB 다음(헤즈업은 버튼=SB) — settleAfterAction이 actingIndex
  // 다음 사람부터 찾으므로 BB 인덱스를 기준점으로 넣는다 (두 경우 모두 성립)
  state.actingIndex = bbIdx
  settleAfterAction(state)
}

export function createPokerEngine(
  deps: { makeDeck: () => string[] } = { makeDeck: newDeck },
): GameEngine<PokerState, PokerIntent> {
  const engine: GameEngine<PokerState, PokerIntent> = {
    type: 'poker',
    minPlayers: 2,
    maxPlayers: 8,

    init(players: EnginePlayer[], options: RoomOptions): PokerState {
      if (players.length < 2 || players.length > 8) {
        throw new Error('포커는 2~8명이 필요합니다')
      }
      const config = options.poker
      const configError = validatePokerOptions(config)
      if (configError) throw new Error(configError)
      const state: PokerState = {
        config,
        handNumber: 0,
        stage: 'HAND_OVER',
        deck: [],
        community: [],
        players: players.map((p) => ({
          id: p.id,
          nickname: p.nickname,
          chips: config.startingChips,
          holeCards: [],
          betThisStreet: 0,
          totalContributed: 0,
          folded: false,
          allIn: false,
          out: false,
          actedThisStreet: false,
        })),
        buttonIndex: 0,
        actingIndex: null,
        currentBet: 0,
        lastFullRaise: config.bigBlind,
        actionDeadline: null,
        handOverAt: null,
        handResult: null,
        gameOver: false,
      }
      startHand(state, deps.makeDeck)
      return state
    },

    applyIntent(
      state: PokerState,
      playerId: string,
      intent: PokerIntent,
    ): EngineResult<PokerState> {
      const next = structuredClone(state)
      const idx = next.players.findIndex((p) => p.id === playerId)
      if (idx === -1) return err('게임 참가자가 아닙니다')

      if (intent.type === 'NEXT_HAND') {
        if (next.stage !== 'HAND_OVER') return err('핸드가 진행 중입니다')
        if (next.gameOver) return err('게임이 종료되었습니다')
        startHand(next, deps.makeDeck)
        return { ok: true, state: next }
      }

      if (intent.type === 'REBUY') {
        if (next.stage !== 'HAND_OVER') return err('핸드 진행 중에는 리바이할 수 없습니다')
        const target = next.players.find((p) => p.id === intent.playerId)
        if (!target || !target.out) return err('리바이 대상이 아닙니다')
        target.chips = next.config.startingChips
        target.out = false
        next.gameOver = next.players.filter((p) => !p.out).length < 2
        next.handOverAt = Date.now()
        return { ok: true, state: next }
      }

      // 베팅 인텐트
      if (next.stage === 'HAND_OVER') return err('베팅 단계가 아닙니다')
      if (next.actingIndex === null || next.actingIndex !== idx) {
        return err('당신의 차례가 아닙니다')
      }
      const p = next.players[idx]

      switch (intent.type) {
        case 'FOLD': {
          p.folded = true
          p.actedThisStreet = true
          break
        }
        case 'CHECK': {
          if (p.betThisStreet !== next.currentBet) {
            return err('체크할 수 없습니다 — 콜 또는 폴드하세요')
          }
          p.actedThisStreet = true
          break
        }
        case 'CALL': {
          const owed = next.currentBet - p.betThisStreet
          if (owed > 0) pay(p, Math.min(owed, p.chips))
          p.actedThisStreet = true
          break
        }
        case 'RAISE_TO': {
          const amount = intent.amount
          if (!Number.isInteger(amount) || amount <= next.currentBet) {
            return err('레이즈 금액이 올바르지 않습니다')
          }
          if (p.actedThisStreet) {
            return err('지금은 콜 또는 폴드만 할 수 있습니다')
          }
          const toAdd = amount - p.betThisStreet
          if (toAdd <= 0) return err('레이즈 금액이 올바르지 않습니다')
          if (toAdd > p.chips) return err('칩이 부족합니다')
          const isAllIn = toAdd === p.chips
          const minTo = next.currentBet + next.lastFullRaise
          if (amount < minTo && !isAllIn) {
            return err(`최소 레이즈는 ${minTo}입니다`)
          }
          pay(p, toAdd)
          if (amount >= minTo) {
            // 풀 레이즈 — 다른 플레이어의 액션 권리가 다시 열린다
            next.lastFullRaise = amount - next.currentBet
            for (const other of next.players) {
              if (other !== p && canAct(other)) other.actedThisStreet = false
            }
          }
          next.currentBet = amount
          p.actedThisStreet = true
          break
        }
        default:
          return err('알 수 없는 인텐트입니다')
      }

      settleAfterAction(next)
      return { ok: true, state: next }
    },

    publicView(state: PokerState): PokerPublicState {
      return {
        handNumber: state.handNumber,
        stage: state.stage,
        community: state.community,
        players: state.players.map((p, i) => ({
          id: p.id,
          nickname: p.nickname,
          seat: i,
          chips: p.chips,
          betThisStreet: p.betThisStreet,
          folded: p.folded,
          allIn: p.allIn,
          out: p.out,
          hasCards: !p.folded && p.holeCards.length === 2,
        })),
        buttonId: state.players[state.buttonIndex]?.id ?? null,
        actingId:
          state.actingIndex !== null
            ? (state.players[state.actingIndex]?.id ?? null)
            : null,
        currentBet: state.currentBet,
        minRaiseTo: state.currentBet + state.lastFullRaise,
        pot: state.players.reduce((s, p) => s + p.totalContributed, 0),
        actionDeadline: state.actionDeadline,
        handResult: state.handResult,
        gameOver: state.gameOver,
        config: state.config,
      }
    },

    privateView(state: PokerState, playerId: string): PokerPrivateState | null {
      const p = state.players.find((pl) => pl.id === playerId)
      if (!p) return null
      return { holeCards: p.holeCards }
    },

    getDeadline(state: PokerState): number | null {
      if (state.stage === 'HAND_OVER') {
        if (state.gameOver || state.handOverAt === null) return null
        return state.handOverAt + HAND_OVER_AUTO_NEXT_MS
      }
      return state.actionDeadline
    },

    timeoutIntent(
      state: PokerState,
    ): { playerId: string; intent: PokerIntent } | null {
      if (state.stage === 'HAND_OVER') {
        if (state.gameOver) return null
        const anyone = state.players.find((p) => !p.out) ?? state.players[0]
        return { playerId: anyone.id, intent: { type: 'NEXT_HAND' } }
      }
      if (state.actingIndex === null) return null
      const p = state.players[state.actingIndex]
      const intent: PokerIntent =
        p.betThisStreet === state.currentBet ? { type: 'CHECK' } : { type: 'FOLD' }
      return { playerId: p.id, intent }
    },

    onPlayerDisconnect(state: PokerState, playerId: string): PokerState | null {
      if (state.stage === 'HAND_OVER') return null
      const idx = state.players.findIndex((player) => player.id === playerId)
      if (idx < 0 || !canAct(state.players[idx])) return null

      // 연결이 끊긴 비올인 플레이어는 차례와 무관하게 즉시 폴드한다.
      const next = structuredClone(state)
      next.players[idx].folded = true
      next.players[idx].actedThisStreet = true
      const live = contenders(next)
      if (live.length === 1) {
        endByFold(next, live[0])
        return next
      }
      if (next.actingIndex === idx) {
        settleAfterAction(next)
      }
      return next
    },
  }
  return engine
}

export const pokerEngine = createPokerEngine()

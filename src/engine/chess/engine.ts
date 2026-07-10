// 체스 엔진 — 규칙 검증은 chess.js에 위임한다.
// 3회 동형반복 감지를 위해 상태는 수순(SAN 목록)을 원본으로 삼고 매번 리플레이한다.

import { Chess } from 'chess.js'
import type { RoomOptions } from '../../net/protocol'
import type { EnginePlayer, EngineResult, GameEngine } from '../../game/types'

export type ChessColor = 'w' | 'b'

export interface ChessResult {
  /** null이면 무승부 */
  winner: ChessColor | null
  reason: string
}

export interface ChessState {
  players: Record<ChessColor, EnginePlayer>
  moves: string[]
  drawOfferBy: ChessColor | null
  /** 연결이 끊긴 플레이어. 재접속 전까지 모든 수를 멈춘다. */
  pausedFor: string | null
  result: ChessResult | null
}

export type ChessIntent =
  | { type: 'MOVE'; from: string; to: string; promotion?: string }
  | { type: 'RESIGN' }
  | { type: 'OFFER_DRAW' }
  | { type: 'ACCEPT_DRAW' }
  | { type: 'DECLINE_DRAW' }

export interface ChessPublicState {
  fen: string
  turn: ChessColor
  players: Record<ChessColor, EnginePlayer>
  moves: string[]
  lastMove: { from: string; to: string } | null
  drawOfferBy: ChessColor | null
  pausedFor: string | null
  inCheck: boolean
  result: ChessResult | null
}

function replay(moves: string[]): Chess {
  const game = new Chess()
  for (const san of moves) game.move(san)
  return game
}

function colorOf(state: ChessState, playerId: string): ChessColor | null {
  if (state.players.w.id === playerId) return 'w'
  if (state.players.b.id === playerId) return 'b'
  return null
}

function endResult(game: Chess): ChessResult | null {
  if (game.isCheckmate()) {
    const winner: ChessColor = game.turn() === 'w' ? 'b' : 'w'
    return { winner, reason: '체크메이트' }
  }
  if (game.isStalemate()) return { winner: null, reason: '스테일메이트' }
  if (game.isThreefoldRepetition()) return { winner: null, reason: '3회 동형반복' }
  if (game.isInsufficientMaterial()) return { winner: null, reason: '기물 부족' }
  if (game.isDraw()) return { winner: null, reason: '50수 규칙' }
  return null
}

export const chessEngine: GameEngine<ChessState, ChessIntent> = {
  type: 'chess',
  minPlayers: 2,
  maxPlayers: 2,

  init(players: EnginePlayer[], options: RoomOptions): ChessState {
    if (players.length !== 2) throw new Error('체스는 정확히 2명이 필요합니다')
    const pref = options.chess.hostColor
    const hostIsWhite =
      pref === 'w' ? true : pref === 'b' ? false : Math.random() < 0.5
    // players[0]이 방장이라는 관례를 따른다 (session-controller가 보장)
    const [host, guest] = players
    return {
      players: hostIsWhite ? { w: host, b: guest } : { w: guest, b: host },
      moves: [],
      drawOfferBy: null,
      pausedFor: null,
      result: null,
    }
  },

  applyIntent(
    state: ChessState,
    playerId: string,
    intent: ChessIntent,
  ): EngineResult<ChessState> {
    const color = colorOf(state, playerId)
    if (!color) return { ok: false, error: '게임 참가자가 아닙니다' }
    if (state.pausedFor) return { ok: false, error: '상대의 재접속을 기다리는 중입니다' }
    if (state.result) return { ok: false, error: '이미 종료된 게임입니다' }

    const next: ChessState = structuredClone(state)

    switch (intent.type) {
      case 'MOVE': {
        const game = replay(state.moves)
        if (game.turn() !== color) return { ok: false, error: '당신의 차례가 아닙니다' }
        let san: string
        try {
          const move = game.move({
            from: intent.from,
            to: intent.to,
            promotion: intent.promotion ?? 'q',
          })
          san = move.san
        } catch {
          return { ok: false, error: '규칙에 맞지 않는 수입니다' }
        }
        next.moves.push(san)
        next.drawOfferBy = null // 수를 두면 무승부 제안은 소멸
        next.result = endResult(game)
        return { ok: true, state: next }
      }
      case 'RESIGN': {
        next.result = {
          winner: color === 'w' ? 'b' : 'w',
          reason: `${color === 'w' ? '백' : '흑'} 기권`,
        }
        return { ok: true, state: next }
      }
      case 'OFFER_DRAW': {
        if (state.drawOfferBy) return { ok: false, error: '이미 무승부 제안이 있습니다' }
        next.drawOfferBy = color
        return { ok: true, state: next }
      }
      case 'ACCEPT_DRAW': {
        if (!state.drawOfferBy || state.drawOfferBy === color) {
          return { ok: false, error: '수락할 무승부 제안이 없습니다' }
        }
        next.drawOfferBy = null
        next.result = { winner: null, reason: '합의 무승부' }
        return { ok: true, state: next }
      }
      case 'DECLINE_DRAW': {
        if (!state.drawOfferBy || state.drawOfferBy === color) {
          return { ok: false, error: '거절할 무승부 제안이 없습니다' }
        }
        next.drawOfferBy = null
        return { ok: true, state: next }
      }
      default:
        return { ok: false, error: '알 수 없는 인텐트입니다' }
    }
  },

  publicView(state: ChessState): ChessPublicState {
    const game = replay(state.moves)
    const history = game.history({ verbose: true })
    const last = history.length > 0 ? history[history.length - 1] : null
    return {
      fen: game.fen(),
      turn: game.turn() as ChessColor,
      players: state.players,
      moves: state.moves,
      lastMove: last ? { from: last.from, to: last.to } : null,
      drawOfferBy: state.drawOfferBy,
      pausedFor: state.pausedFor,
      inCheck: game.inCheck(),
      result: state.result,
    }
  },

  privateView(): null {
    return null // 체스는 은닉 정보가 없다
  },

  getDeadline(): null {
    return null // v1은 시간제한 없음
  },

  timeoutIntent(): null {
    return null
  },

  onPlayerDisconnect(state, playerId): ChessState | null {
    if (state.result || !colorOf(state, playerId)) return null
    return { ...structuredClone(state), pausedFor: playerId }
  },

  onPlayerReconnect(state, playerId): ChessState | null {
    if (state.pausedFor !== playerId) return null
    return { ...structuredClone(state), pausedFor: null }
  },
}

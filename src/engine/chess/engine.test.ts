import { describe, expect, it } from 'vitest'
import { DEFAULT_ROOM_OPTIONS, type RoomOptions } from '../../net/protocol'
import {
  chessEngine,
  type ChessIntent,
  type ChessPublicState,
  type ChessState,
} from './engine'

const HOST = { id: 'host', nickname: '방장' }
const GUEST = { id: 'g1', nickname: '게스트' }

function optionsWithHostColor(hostColor: 'w' | 'b' | 'random'): RoomOptions {
  return { ...DEFAULT_ROOM_OPTIONS, chess: { hostColor } }
}

function initWhiteHost(): ChessState {
  return chessEngine.init([HOST, GUEST], optionsWithHostColor('w'))
}

function apply(state: ChessState, playerId: string, intent: ChessIntent): ChessState {
  const res = chessEngine.applyIntent(state, playerId, intent)
  if (!res.ok) throw new Error(`intent 실패: ${res.error}`)
  return res.state
}

describe('체스 엔진', () => {
  it('방장 색 설정이 반영된다', () => {
    const state = chessEngine.init([HOST, GUEST], optionsWithHostColor('b'))
    expect(state.players.b.id).toBe('host')
    expect(state.players.w.id).toBe('g1')
  })

  it('차례가 아닌 플레이어의 수는 거부된다', () => {
    const state = initWhiteHost()
    const res = chessEngine.applyIntent(state, 'g1', {
      type: 'MOVE',
      from: 'e7',
      to: 'e5',
    })
    expect(res.ok).toBe(false)
  })

  it('규칙에 맞지 않는 수는 거부된다', () => {
    const state = initWhiteHost()
    const res = chessEngine.applyIntent(state, 'host', {
      type: 'MOVE',
      from: 'e2',
      to: 'e5',
    })
    expect(res.ok).toBe(false)
  })

  it('정상 수는 적용되고 공개 뷰에 반영된다', () => {
    let state = initWhiteHost()
    state = apply(state, 'host', { type: 'MOVE', from: 'e2', to: 'e4' })
    const view = chessEngine.publicView(state) as ChessPublicState
    expect(view.turn).toBe('b')
    expect(view.moves).toEqual(['e4'])
    expect(view.lastMove).toEqual({ from: 'e2', to: 'e4' })
  })

  it('체크메이트를 감지한다 (폴스 메이트)', () => {
    let state = initWhiteHost()
    state = apply(state, 'host', { type: 'MOVE', from: 'f2', to: 'f3' })
    state = apply(state, 'g1', { type: 'MOVE', from: 'e7', to: 'e5' })
    state = apply(state, 'host', { type: 'MOVE', from: 'g2', to: 'g4' })
    state = apply(state, 'g1', { type: 'MOVE', from: 'd8', to: 'h4' })
    expect(state.result).toMatchObject({ winner: 'b', reason: '체크메이트' })
    // 종료 후 수는 거부
    const after = chessEngine.applyIntent(state, 'host', {
      type: 'MOVE',
      from: 'e2',
      to: 'e4',
    })
    expect(after.ok).toBe(false)
  })

  it('기권과 무승부 합의가 동작한다', () => {
    let state = initWhiteHost()
    const resigned = apply(state, 'g1', { type: 'RESIGN' })
    expect(resigned.result?.winner).toBe('w')

    state = apply(state, 'host', { type: 'OFFER_DRAW' })
    expect(state.drawOfferBy).toBe('w')
    // 본인은 수락 불가
    expect(chessEngine.applyIntent(state, 'host', { type: 'ACCEPT_DRAW' }).ok).toBe(false)
    state = apply(state, 'g1', { type: 'ACCEPT_DRAW' })
    expect(state.result).toMatchObject({ winner: null, reason: '합의 무승부' })
  })

  it('수를 두면 무승부 제안이 소멸한다', () => {
    let state = initWhiteHost()
    state = apply(state, 'host', { type: 'OFFER_DRAW' })
    state = apply(state, 'host', { type: 'MOVE', from: 'e2', to: 'e4' })
    expect(state.drawOfferBy).toBeNull()
  })
})

describe('체스 엔진: 연결 복구', () => {
  it('상대 연결이 끊기면 게임을 멈추고 재접속 시 해제한다', () => {
    const state = initWhiteHost()
    const paused = chessEngine.onPlayerDisconnect(state, 'g1')
    expect(paused?.pausedFor).toBe('g1')
    expect(chessEngine.applyIntent(paused!, 'host', { type: 'MOVE', from: 'e2', to: 'e4' }).ok).toBe(false)
    const resumed = chessEngine.onPlayerReconnect!(paused!, 'g1')
    expect(resumed?.pausedFor).toBeNull()
  })
})

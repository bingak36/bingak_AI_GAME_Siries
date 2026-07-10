import { describe, expect, it } from 'vitest'
import { DEFAULT_ROOM_OPTIONS, type RoomOptions } from '../../net/protocol'
import { createPokerEngine } from './engine'
import type { PokerIntent, PokerPlayerState, PokerState } from './types'

const CONFIG = { startingChips: 10_000, smallBlind: 50, bigBlind: 100, actionTimeoutSec: 30 }

function options(over?: Partial<typeof CONFIG>): RoomOptions {
  return { ...DEFAULT_ROOM_OPTIONS, poker: { ...CONFIG, ...over } }
}

/**
 * 스택 덱 구성 — 엔진의 딜 순서와 동일하게 배치한다.
 * 딜 순서: 버튼 다음부터 시계방향 두 바퀴(한 장씩) → 플랍 3 → 턴 → 리버
 */
function stackedDeck(
  holes: string[][], // seat 순서대로 [c1, c2]
  community: string[],
  button = 0,
): string[] {
  const n = holes.length
  const order: number[] = []
  for (let k = 1; k <= n; k++) order.push((button + k) % n)
  const deck: string[] = []
  for (let round = 0; round < 2; round++) {
    for (const i of order) deck.push(holes[i][round])
  }
  deck.push(...community)
  return deck
}

function engineWithDeck(deck: string[]) {
  return createPokerEngine({ makeDeck: () => [...deck] })
}

function players(n: number) {
  return Array.from({ length: n }, (_, i) => ({ id: `p${i}`, nickname: `P${i}` }))
}

function apply(
  engine: ReturnType<typeof createPokerEngine>,
  state: PokerState,
  playerId: string,
  intent: PokerIntent,
): PokerState {
  const res = engine.applyIntent(state, playerId, intent)
  if (!res.ok) throw new Error(`intent 실패: ${res.error}`)
  return res.state
}

function testPlayer(
  id: string,
  over: Partial<PokerPlayerState> = {},
): PokerPlayerState {
  return {
    id,
    nickname: id,
    chips: 1000,
    holeCards: [],
    betThisStreet: 0,
    totalContributed: 0,
    folded: false,
    allIn: false,
    out: false,
    actedThisStreet: false,
    ...over,
  }
}

function baseState(over: Partial<PokerState>): PokerState {
  return {
    config: CONFIG,
    handNumber: 1,
    stage: 'PREFLOP',
    deck: [],
    community: [],
    players: [],
    buttonIndex: 0,
    actingIndex: null,
    currentBet: 0,
    lastFullRaise: CONFIG.bigBlind,
    actionDeadline: null,
    handOverAt: null,
    handResult: null,
    gameOver: false,
    ...over,
  }
}

const BORING_COMMUNITY = ['Qd', 'Jc', '9h', '5c', '3d']

describe('홀덤: 핸드 시작과 블라인드', () => {
  it('3인: 버튼 다음이 SB, 그 다음이 BB, UTG(버튼)가 첫 액터', () => {
    const deck = stackedDeck(
      [['2c', '7d'], ['As', 'Ad'], ['Kh', 'Kd']],
      BORING_COMMUNITY,
    )
    const engine = engineWithDeck(deck)
    const state = engine.init(players(3), options())
    expect(state.stage).toBe('PREFLOP')
    expect(state.players[1].betThisStreet).toBe(50) // SB
    expect(state.players[2].betThisStreet).toBe(100) // BB
    expect(state.actingIndex).toBe(0) // BB 다음 = 버튼(3인)
    expect(state.currentBet).toBe(100)
    expect(state.players[0].holeCards).toEqual(['2c', '7d'])
  })

  it('헤즈업: 버튼이 SB이며 프리플랍 첫 액터', () => {
    const deck = stackedDeck([['2c', '7d'], ['As', 'Ad']], BORING_COMMUNITY)
    const engine = engineWithDeck(deck)
    const state = engine.init(players(2), options())
    expect(state.players[0].betThisStreet).toBe(50) // 버튼 = SB
    expect(state.players[1].betThisStreet).toBe(100)
    expect(state.actingIndex).toBe(0)
  })
})

describe('홀덤: 폴드 승리', () => {
  it('전원 폴드 시 남은 한 명이 팟을 가져가고 미매칭 블라인드는 반환', () => {
    const deck = stackedDeck(
      [['2c', '7d'], ['As', 'Ad'], ['Kh', 'Kd']],
      BORING_COMMUNITY,
    )
    const engine = engineWithDeck(deck)
    let state = engine.init(players(3), options())
    state = apply(engine, state, 'p0', { type: 'FOLD' })
    state = apply(engine, state, 'p1', { type: 'FOLD' })
    expect(state.stage).toBe('HAND_OVER')
    expect(state.handResult?.byFold).toBe(true)
    // BB는 미매칭 50 반환 + SB의 50 획득 → +50
    expect(state.players[2].chips).toBe(10_050)
    expect(state.players[1].chips).toBe(9_950)
  })
})

describe('홀덤: 쇼다운', () => {
  it('체크다운 후 최고 핸드가 팟 전체를 가져간다', () => {
    const deck = stackedDeck(
      [['2c', '7d'], ['As', 'Ad'], ['Kh', 'Kd']],
      BORING_COMMUNITY,
    )
    const engine = engineWithDeck(deck)
    let state = engine.init(players(3), options())
    // 프리플랍: 콜 - 콜 - 체크
    state = apply(engine, state, 'p0', { type: 'CALL' })
    state = apply(engine, state, 'p1', { type: 'CALL' })
    state = apply(engine, state, 'p2', { type: 'CHECK' })
    expect(state.stage).toBe('FLOP')
    // 플랍/턴/리버: 전원 체크 (버튼 다음인 p1부터)
    for (const street of ['TURN', 'RIVER', 'HAND_OVER'] as const) {
      state = apply(engine, state, 'p1', { type: 'CHECK' })
      state = apply(engine, state, 'p2', { type: 'CHECK' })
      state = apply(engine, state, 'p0', { type: 'CHECK' })
      expect(state.stage).toBe(street)
    }
    expect(state.handResult?.byFold).toBe(false)
    expect(state.players[1].chips).toBe(10_200) // AA 승리: -100 + 300
    expect(state.players[0].chips).toBe(9_900)
    expect(state.players[2].chips).toBe(9_900)
    expect(state.handResult?.pots[0].winners).toEqual(['p1'])
    // 칩 보존
    expect(state.players.reduce((s, p) => s + p.chips, 0)).toBe(30_000)
  })
})

describe('홀덤: 레이즈 규칙', () => {
  function freshState() {
    const deck = stackedDeck(
      [['2c', '7d'], ['As', 'Ad'], ['Kh', 'Kd']],
      BORING_COMMUNITY,
    )
    const engine = engineWithDeck(deck)
    return { engine, state: engine.init(players(3), options()) }
  }

  it('최소 레이즈 미달은 거부된다 (올인 제외)', () => {
    const { engine, state } = freshState()
    const res = engine.applyIntent(state, 'p0', { type: 'RAISE_TO', amount: 150 })
    expect(res.ok).toBe(false)
  })

  it('풀 레이즈는 currentBet과 minRaise를 갱신하고 액션을 다시 연다', () => {
    const { engine, state } = freshState()
    let s = apply(engine, state, 'p0', { type: 'RAISE_TO', amount: 300 })
    expect(s.currentBet).toBe(300)
    expect(s.lastFullRaise).toBe(200)
    // SB가 리레이즈 (최소 500)
    const tooSmall = engine.applyIntent(s, 'p1', { type: 'RAISE_TO', amount: 400 })
    expect(tooSmall.ok).toBe(false)
    s = apply(engine, s, 'p1', { type: 'RAISE_TO', amount: 500 })
    expect(s.currentBet).toBe(500)
    // 원 레이저(p0)도 다시 액션 가능해야 한다
    s = apply(engine, s, 'p2', { type: 'FOLD' })
    s = apply(engine, s, 'p0', { type: 'RAISE_TO', amount: 800 })
    expect(s.currentBet).toBe(800)
  })

  it('숏 올인 레이즈는 이미 행동한 플레이어의 리레이즈를 허용하지 않는다', () => {
    // 플랍: p1이 100 베팅 → p2가 150 숏 올인 → p1은 콜/폴드만 가능
    const state = baseState({
      stage: 'FLOP',
      community: ['Qd', 'Jc', '9h'],
      players: [
        testPlayer('p0', { folded: true }),
        testPlayer('p1', {
          chips: 900,
          betThisStreet: 100,
          totalContributed: 100,
          actedThisStreet: true,
          holeCards: ['As', 'Ad'],
        }),
        testPlayer('p2', {
          chips: 150,
          totalContributed: 0,
          holeCards: ['Kh', 'Kd'],
        }),
      ],
      actingIndex: 2,
      currentBet: 100,
      lastFullRaise: 100,
    })
    const engine = engineWithDeck([])
    // 숏 올인 (150 < 최소 레이즈 200이지만 올인이라 허용)
    const s = apply(engine, state, 'p2', { type: 'RAISE_TO', amount: 150 })
    expect(s.currentBet).toBe(150)
    expect(s.players[2].allIn).toBe(true)
    // p1은 이미 행동했으므로 리레이즈 불가
    const reraise = engine.applyIntent(s, 'p1', { type: 'RAISE_TO', amount: 300 })
    expect(reraise.ok).toBe(false)
    // 콜은 가능
    const called = apply(engine, s, 'p1', { type: 'CALL' })
    expect(called.players[1].betThisStreet).toBe(0) // 스트리트 정산 후
    expect(called.stage).toBe('HAND_OVER') // 상대 올인 → 런아웃 쇼다운
  })
})

describe('홀덤: 사이드팟', () => {
  it('올인 레벨별로 팟이 나뉘고 각 팟은 자격자 중 최고 핸드에게 간다', () => {
    // A(100 올인), B(300 올인), C(300 콜) — A가 최고, B가 차고 핸드
    const state = baseState({
      stage: 'RIVER',
      community: BORING_COMMUNITY,
      players: [
        testPlayer('A', {
          chips: 0,
          allIn: true,
          totalContributed: 100,
          holeCards: ['As', 'Ah'],
        }),
        testPlayer('B', {
          chips: 0,
          allIn: true,
          totalContributed: 300,
          holeCards: ['Ks', 'Kc'],
        }),
        testPlayer('C', {
          chips: 700,
          totalContributed: 300,
          holeCards: ['2s', '7h'],
        }),
      ],
      actingIndex: 2,
    })
    const engine = engineWithDeck([])
    const s = apply(engine, state, 'C', { type: 'CHECK' })
    expect(s.stage).toBe('HAND_OVER')
    expect(s.handResult?.pots).toHaveLength(2)
    expect(s.handResult?.pots[0]).toMatchObject({ amount: 300, winners: ['A'] })
    expect(s.handResult?.pots[1]).toMatchObject({ amount: 400, winners: ['B'] })
    expect(s.players[0].chips).toBe(300)
    expect(s.players[1].chips).toBe(400)
    expect(s.players[2].chips).toBe(700)
  })

  it('무승부 팟은 균등 분할하고 홀수 칩은 버튼 왼쪽 승자부터 받는다', () => {
    // 보드가 그대로 최고 핸드 → A, B 무승부. 죽은 돈 1 포함 팟 305
    const state = baseState({
      stage: 'RIVER',
      community: ['As', 'Ks', 'Qs', 'Js', 'Ts'],
      players: [
        testPlayer('A', {
          chips: 848,
          totalContributed: 152,
          holeCards: ['2c', '3d'],
          actedThisStreet: true,
        }),
        testPlayer('B', {
          chips: 848,
          totalContributed: 152,
          holeCards: ['4c', '5d'],
        }),
        testPlayer('F', { folded: true, totalContributed: 1, chips: 999 }),
      ],
      actingIndex: 1,
    })
    const engine = engineWithDeck([])
    const s = apply(engine, state, 'B', { type: 'CHECK' })
    expect(s.stage).toBe('HAND_OVER')
    // 버튼(A=0) 왼쪽 첫 승자는 B → B가 153, A가 152
    expect(s.players[1].chips).toBe(848 + 153)
    expect(s.players[0].chips).toBe(848 + 152)
  })
})

describe('홀덤: 미콜 베팅 반환', () => {
  it('상대 올인보다 큰 베팅의 초과분은 돌려받는다', () => {
    const state = baseState({
      stage: 'FLOP',
      community: ['Qd', 'Jc', '9h'],
      players: [
        testPlayer('A', { chips: 900, totalContributed: 100, holeCards: ['As', 'Ah'] }),
        testPlayer('B', { chips: 300, totalContributed: 100, holeCards: ['Ks', 'Kc'] }),
        testPlayer('F', { folded: true, totalContributed: 100, chips: 900 }),
      ],
      actingIndex: 0,
      buttonIndex: 2,
    })
    const engine = engineWithDeck(['3s', '4h']) // 턴/리버 런아웃용
    let s = apply(engine, state, 'A', { type: 'RAISE_TO', amount: 500 })
    s = apply(engine, s, 'B', { type: 'CALL' }) // 300 올인
    expect(s.stage).toBe('HAND_OVER')
    // A는 200 반환 → 총 투입 400. 팟 = 400 + 400 + 100(죽은 돈) = 900 → A 승리
    expect(s.players[0].chips).toBe(900 - 500 + 200 + 900)
    expect(s.players[1].chips).toBe(0)
    expect(s.players[1].out).toBe(true)
  })
})

describe('홀덤: 핸드 전환과 게임 종료', () => {
  it('NEXT_HAND로 버튼이 회전하고 블라인드가 이동한다', () => {
    const deck = stackedDeck([['2c', '7d'], ['As', 'Ad']], BORING_COMMUNITY)
    const engine = engineWithDeck(deck)
    let state = engine.init(players(2), options())
    state = apply(engine, state, 'p0', { type: 'FOLD' })
    expect(state.stage).toBe('HAND_OVER')
    state = apply(engine, state, 'p1', { type: 'NEXT_HAND' })
    expect(state.handNumber).toBe(2)
    expect(state.buttonIndex).toBe(1)
    expect(state.players[1].betThisStreet).toBe(50) // 새 버튼 = SB
    expect(state.players[0].betThisStreet).toBe(100)
    expect(state.actingIndex).toBe(1)
  })

  it('파산한 플레이어는 out 처리되고 1명 남으면 gameOver', () => {
    // 헤즈업 올인 대결 — p0 승리 스택 덱
    const deck = stackedDeck([['As', 'Ad'], ['2c', '7d']], BORING_COMMUNITY)
    const engine = engineWithDeck(deck)
    let state = engine.init(players(2), options({ startingChips: 200 }))
    state = apply(engine, state, 'p0', { type: 'RAISE_TO', amount: 200 }) // 올인
    state = apply(engine, state, 'p1', { type: 'CALL' })
    expect(state.stage).toBe('HAND_OVER')
    expect(state.players[0].chips).toBe(400)
    expect(state.players[1].chips).toBe(0)
    expect(state.players[1].out).toBe(true)
    expect(state.gameOver).toBe(true)
    // 리바이하면 게임 재개 가능
    state = apply(engine, state, 'p0', { type: 'REBUY', playerId: 'p1' })
    expect(state.gameOver).toBe(false)
    expect(state.players[1].chips).toBe(200)
  })
})

describe('홀덤: 타임아웃 인텐트', () => {
  it('베팅이 매칭된 상태면 체크, 아니면 폴드', () => {
    const deck = stackedDeck(
      [['2c', '7d'], ['As', 'Ad'], ['Kh', 'Kd']],
      BORING_COMMUNITY,
    )
    const engine = engineWithDeck(deck)
    const state = engine.init(players(3), options())
    // p0은 100을 콜해야 하는 상황 → 폴드
    expect(engine.timeoutIntent(state)).toMatchObject({
      playerId: 'p0',
      intent: { type: 'FOLD' },
    })
    const called = apply(engine, state, 'p0', { type: 'CALL' })
    const sbCalled = apply(engine, called, 'p1', { type: 'CALL' })
    // BB는 매칭 상태 → 체크
    expect(engine.timeoutIntent(sbCalled)).toMatchObject({
      playerId: 'p2',
      intent: { type: 'CHECK' },
    })
  })
})

describe('홀덤: 연결 이탈과 설정 검증', () => {
  it('차례가 아닌 비올인 플레이어도 즉시 폴드 처리한다', () => {
    const engine = engineWithDeck(stackedDeck([['2c', '7d'], ['As', 'Ad'], ['Kh', 'Kd']], BORING_COMMUNITY))
    const state = engine.init(players(3), options())
    const next = engine.onPlayerDisconnect(state, 'p2')
    expect(next?.players[2].folded).toBe(true)
    expect(next?.actingIndex).toBe(0)
  })

  it('유효하지 않은 포커 설정으로는 엔진을 시작하지 않는다', () => {
    const engine = engineWithDeck([])
    expect(() => engine.init(players(2), options({ startingChips: 1 }))).toThrow()
  })
})

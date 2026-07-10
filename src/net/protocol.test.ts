import { describe, expect, it } from 'vitest'
import { parseClientMessage, validatePokerOptions } from './protocol'

describe('P2P 프로토콜 검증', () => {
  it('손상된 메시지와 과도한 채팅을 거부한다', () => {
    expect(parseClientMessage('{"t":"JOIN","nickname":null}')).toBeNull()
    expect(parseClientMessage('{"t":"INTENT","intent":null}')).toBeNull()
    expect(parseClientMessage(JSON.stringify({ t: 'CHAT', text: 'x'.repeat(301) }))).toBeNull()
  })

  it('포커 설정의 경계와 블라인드 관계를 검증한다', () => {
    expect(validatePokerOptions({ startingChips: 1, smallBlind: 50, bigBlind: 100, actionTimeoutSec: 30 })).not.toBeNull()
    expect(validatePokerOptions({ startingChips: 1_000, smallBlind: 100, bigBlind: 150, actionTimeoutSec: 30 })).not.toBeNull()
    expect(validatePokerOptions({ startingChips: 1_000, smallBlind: 50, bigBlind: 100, actionTimeoutSec: 30 })).toBeNull()
  })
})
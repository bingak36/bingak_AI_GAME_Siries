import { useEffect, useMemo, useState } from 'react'
import type {
  PokerPrivateState,
  PokerPublicPlayer,
  PokerPublicState,
} from '../../engine/poker/types'
import { useRoomStore } from '../../store/room-store'
import {
  hostEndGame,
  hostRebuy,
  sendIntent,
} from '../../store/session-controller'
import './poker.css'

const SUIT_GLYPH: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' }

function fmt(n: number): string {
  return n.toLocaleString('ko-KR')
}

export function PlayingCard({
  card,
  hidden,
  size = 'md',
  delay = 0,
}: {
  card?: string | null
  hidden?: boolean
  size?: 'sm' | 'md' | 'lg'
  delay?: number
}) {
  if (hidden || !card) {
    return (
      <span
        className={`pcard pcard-${size} pcard-back`}
        style={{ animationDelay: `${delay}ms` }}
      />
    )
  }
  const rank = card[0] === 'T' ? '10' : card[0]
  const suit = SUIT_GLYPH[card[1]] ?? card[1]
  const red = card[1] === 'h' || card[1] === 'd'
  return (
    <span
      className={`pcard pcard-${size} ${red ? 'red' : 'black'}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      <b>{rank}</b>
      <i>{suit}</i>
    </span>
  )
}

function useCountdown(deadline: number | null): number | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (deadline === null) return
    const t = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(t)
  }, [deadline])
  if (deadline === null) return null
  return Math.max(0, deadline - now)
}

/** 자기 좌석이 항상 아래 중앙에 오도록 타원 위 좌표 계산 */
function seatPosition(displayIndex: number, total: number) {
  const t = (displayIndex / total) * Math.PI * 2
  return {
    left: `${50 - 41 * Math.sin(t)}%`,
    top: `${50 + 37 * Math.cos(t)}%`,
  }
}

const STAGE_LABEL: Record<string, string> = {
  PREFLOP: '프리플랍',
  FLOP: '플랍',
  TURN: '턴',
  RIVER: '리버',
  HAND_OVER: '핸드 종료',
}

export function PokerGame() {
  const pub = useRoomStore((s) => s.publicState) as PokerPublicState | null
  const priv = useRoomStore((s) => s.privateState) as PokerPrivateState | null
  const selfId = useRoomStore((s) => s.selfId)
  const role = useRoomStore((s) => s.role)
  const roomPlayers = useRoomStore((s) => s.players)

  if (!pub) {
    return (
      <div className="game-loading">
        <span className="spinner" /> 카드를 준비하는 중…
      </div>
    )
  }

  const myIdx = pub.players.findIndex((p) => p.id === selfId)
  const isPlayer = myIdx >= 0
  const anchor = isPlayer ? myIdx : 0
  const displaySeats = [
    ...pub.players.slice(anchor),
    ...pub.players.slice(0, anchor),
  ]

  const me = isPlayer ? pub.players[myIdx] : null
  const isMyTurn = isPlayer && pub.actingId === selfId

  const revealMap = new Map(
    (pub.handResult?.reveals ?? []).map((r) => [r.playerId, r]),
  )
  const winnerIds = new Set(
    (pub.handResult?.pots ?? []).flatMap((p) => p.winners),
  )
  const connectionOf = (id: string) =>
    roomPlayers.find((p) => p.id === id)?.connected ?? true

  return (
    <div className="poker">
      <div className="poker-table-outer">
        <div className="poker-table">
          <div className="poker-table-rim" aria-hidden />

          <div className="poker-center">
            <div className="poker-stage-label">
              핸드 #{pub.handNumber} · {STAGE_LABEL[pub.stage] ?? pub.stage}
            </div>
            <div className="poker-community">
              {Array.from({ length: 5 }, (_, i) => (
                <PlayingCard
                  key={pub.community[i] ? `${pub.handNumber}-${pub.community[i]}` : `slot-${i}`}
                  card={pub.community[i] ?? null}
                  hidden={!pub.community[i]}
                  size="lg"
                  delay={i * 90}
                />
              ))}
            </div>
            <div className="poker-pot">
              팟 <b>{fmt(pub.pot)}</b>
            </div>
          </div>

          {displaySeats.map((seat, di) => (
            <Seat
              key={seat.id}
              player={seat}
              pos={seatPosition(di, displaySeats.length)}
              isSelf={seat.id === selfId}
              isButton={pub.buttonId === seat.id}
              isActing={pub.actingId === seat.id && pub.stage !== 'HAND_OVER'}
              isWinner={winnerIds.has(seat.id)}
              connected={connectionOf(seat.id)}
              holeCards={
                seat.id === selfId
                  ? (priv?.holeCards ?? [])
                  : (revealMap.get(seat.id)?.cards ?? null)
              }
              handName={revealMap.get(seat.id)?.handName ?? null}
              handNumber={pub.handNumber}
            />
          ))}
        </div>
      </div>

      {pub.stage === 'HAND_OVER' && pub.handResult && (
        <HandResultPanel pub={pub} isHost={role === 'host'} />
      )}

      {!isPlayer && (
        <div className="poker-bar poker-spectating">
          관전 중입니다 — 다음 게임부터 참가할 수 있어요.
        </div>
      )}

      {isPlayer && pub.stage !== 'HAND_OVER' && (
        <ActionBar pub={pub} me={me!} isMyTurn={isMyTurn} />
      )}
    </div>
  )
}

function Seat({
  player,
  pos,
  isSelf,
  isButton,
  isActing,
  isWinner,
  connected,
  holeCards,
  handName,
  handNumber,
}: {
  player: PokerPublicPlayer
  pos: { left: string; top: string }
  isSelf: boolean
  isButton: boolean
  isActing: boolean
  isWinner: boolean
  connected: boolean
  /** null이면 뒷면 표시 */
  holeCards: string[] | null
  handName: string | null
  handNumber: number
}) {
  const status = player.out
    ? '탈락'
    : player.folded
      ? '폴드'
      : player.allIn
        ? '올인'
        : null

  return (
    <div
      className={[
        'poker-seat',
        isActing ? 'acting' : '',
        isWinner ? 'winner' : '',
        player.folded || player.out ? 'muted' : '',
      ].join(' ')}
      style={pos}
    >
      <div className="poker-seat-cards">
        {player.hasCards &&
          (holeCards ? (
            holeCards.map((c, i) => (
              <PlayingCard
                key={`${handNumber}-${c}`}
                card={c}
                size="sm"
                delay={i * 80}
              />
            ))
          ) : (
            <>
              <PlayingCard hidden size="sm" />
              <PlayingCard hidden size="sm" delay={80} />
            </>
          ))}
      </div>
      <div className="poker-seat-box">
        <div className="poker-seat-name">
          {isButton && (
            <span className="poker-dealer" title="딜러 버튼">
              D
            </span>
          )}
          <span className={isSelf ? 'self' : ''}>{player.nickname}</span>
          {!connected && !player.out && <span className="poker-offline">✕</span>}
        </div>
        <div className="poker-seat-chips mono">{fmt(player.chips)}</div>
        {status && <div className="poker-seat-status">{status}</div>}
        {handName && <div className="poker-seat-hand">{handName}</div>}
      </div>
      {player.betThisStreet > 0 && (
        <div className="poker-seat-bet mono">{fmt(player.betThisStreet)}</div>
      )}
    </div>
  )
}

function ActionBar({
  pub,
  me,
  isMyTurn,
}: {
  pub: PokerPublicState
  me: PokerPublicPlayer
  isMyTurn: boolean
}) {
  const toCall = Math.min(pub.currentBet - me.betThisStreet, me.chips)
  const maxTo = me.betThisStreet + me.chips // 올인 총액
  const minTo = Math.min(pub.minRaiseTo, maxTo)
  const [raiseTo, setRaiseTo] = useState(minTo)
  const remaining = useCountdown(isMyTurn ? pub.actionDeadline : null)

  useEffect(() => {
    setRaiseTo(minTo)
    // 새 차례/스트리트마다 초기화
  }, [minTo, pub.stage, pub.actingId])

  if (me.folded || me.allIn || me.out) {
    return (
      <div className="poker-bar poker-spectating">
        {me.out ? '탈락했습니다' : me.allIn ? '올인 — 결과를 기다리는 중' : '폴드했습니다'}
      </div>
    )
  }

  if (!isMyTurn) {
    const acting = pub.players.find((p) => p.id === pub.actingId)
    return (
      <div className="poker-bar poker-waiting">
        {acting ? `${acting.nickname} 님의 차례…` : '진행 중…'}
      </div>
    )
  }

  const canRaise = maxTo > pub.currentBet
  const clampedRaise = Math.max(
    Math.min(raiseTo, maxTo),
    Math.min(minTo, maxTo),
  )
  const timeoutTotal = pub.config.actionTimeoutSec * 1000
  const timeRatio = remaining !== null ? remaining / timeoutTotal : 1

  return (
    <div className="poker-bar poker-actions">
      {remaining !== null && (
        <div className="poker-timer" aria-hidden>
          <div
            className={`poker-timer-fill ${timeRatio < 0.25 ? 'urgent' : ''}`}
            style={{ width: `${Math.min(100, timeRatio * 100)}%` }}
          />
        </div>
      )}
      <div className="poker-actions-row">
        <button
          className="btn btn-danger"
          onClick={() => sendIntent({ type: 'FOLD' })}
        >
          폴드
        </button>
        {toCall <= 0 ? (
          <button className="btn" onClick={() => sendIntent({ type: 'CHECK' })}>
            체크
          </button>
        ) : (
          <button className="btn" onClick={() => sendIntent({ type: 'CALL' })}>
            콜 {fmt(toCall)}
            {toCall >= me.chips ? ' (올인)' : ''}
          </button>
        )}
        {canRaise && (
          <div className="poker-raise">
            <input
              type="range"
              min={Math.min(minTo, maxTo)}
              max={maxTo}
              step={1}
              value={clampedRaise}
              onChange={(e) => setRaiseTo(Number(e.target.value))}
            />
            <input
              type="number"
              className="poker-raise-num mono"
              min={Math.min(minTo, maxTo)}
              max={maxTo}
              value={clampedRaise}
              onChange={(e) => setRaiseTo(Number(e.target.value))}
            />
            <button
              className="btn btn-sm poker-quick"
              onClick={() => setRaiseTo(Math.min(maxTo, pub.pot + pub.currentBet))}
            >
              팟
            </button>
            <button
              className="btn btn-sm poker-quick"
              onClick={() => setRaiseTo(maxTo)}
            >
              올인
            </button>
            <button
              className="btn btn-primary"
              onClick={() => sendIntent({ type: 'RAISE_TO', amount: clampedRaise })}
            >
              {clampedRaise >= maxTo ? '올인' : pub.currentBet > 0 ? '레이즈' : '베팅'}{' '}
              {fmt(clampedRaise)}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function HandResultPanel({
  pub,
  isHost,
}: {
  pub: PokerPublicState
  isHost: boolean
}) {
  const result = pub.handResult!
  const nameOf = (id: string) =>
    pub.players.find((p) => p.id === id)?.nickname ?? id
  const outPlayers = pub.players.filter((p) => p.out)
  const champion = useMemo(() => {
    if (!pub.gameOver) return null
    return [...pub.players].sort((a, b) => b.chips - a.chips)[0]
  }, [pub])

  return (
    <div className="poker-result panel">
      {pub.gameOver && champion ? (
        <h3>🏆 {champion.nickname} 님의 최종 승리!</h3>
      ) : (
        <h3>{result.byFold ? '폴드 승리' : '쇼다운'}</h3>
      )}
      <ul>
        {result.pots.map((pot, i) => (
          <li key={i}>
            <span className="poker-result-pot mono">{fmt(pot.amount)}</span>
            <span className="poker-result-winners">
              {pot.winners.map(nameOf).join(', ')}
            </span>
            {pot.handName && (
              <span className="poker-result-hand">{pot.handName}</span>
            )}
          </li>
        ))}
      </ul>
      {!pub.gameOver && (
        <p className="poker-result-next">잠시 후 다음 핸드가 시작됩니다…</p>
      )}
      {isHost && (
        <div className="poker-result-actions">
          {!pub.gameOver && (
            <button
              className="btn btn-sm"
              onClick={() => sendIntent({ type: 'NEXT_HAND' })}
            >
              바로 다음 핸드
            </button>
          )}
          {outPlayers.map((p) => (
            <button
              key={p.id}
              className="btn btn-sm"
              onClick={() => hostRebuy(p.id)}
            >
              {p.nickname} 리바이
            </button>
          ))}
          <button className="btn btn-sm btn-ghost" onClick={hostEndGame}>
            게임 종료
          </button>
        </div>
      )}
    </div>
  )
}

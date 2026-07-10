import { Chess } from 'chess.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Chessboard } from 'react-chessboard'
import type {
  ChessColor,
  ChessPublicState,
} from '../../engine/chess/engine'
import { useRoomStore } from '../../store/room-store'
import { hostEndGame, sendIntent } from '../../store/session-controller'
import './chess.css'

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      setWidth(Math.floor(entries[0].contentRect.width))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { ref, width }
}

export function ChessGame() {
  const pub = useRoomStore((s) => s.publicState) as ChessPublicState | null
  const selfId = useRoomStore((s) => s.selfId)
  const players = useRoomStore((s) => s.players)
  const role = useRoomStore((s) => s.role)
  const { ref, width } = useElementWidth<HTMLDivElement>()

  const myColor: ChessColor | null = useMemo(() => {
    if (!pub || !selfId) return null
    if (pub.players.w.id === selfId) return 'w'
    if (pub.players.b.id === selfId) return 'b'
    return null
  }, [pub, selfId])

  if (!pub) {
    return (
      <div className="game-loading">
        <span className="spinner" /> 게임을 준비하는 중…
      </div>
    )
  }

  const isMyTurn = myColor !== null && pub.turn === myColor && !pub.result && !pub.pausedFor
  const orientation = myColor === 'b' ? 'black' : 'white'

  function onPieceDrop(source: string, target: string): boolean {
    if (!isMyTurn || !pub) return false
    // 로컬 선검증(UX) — 최종 판정은 방장 엔진이 한다
    try {
      const probe = new Chess(pub.fen)
      const move = probe.move({ from: source, to: target, promotion: 'q' })
      if (!move) return false
    } catch {
      return false
    }
    sendIntent({ type: 'MOVE', from: source, to: target, promotion: 'q' })
    return true
  }

  const squareStyles: Record<string, React.CSSProperties> = {}
  if (pub.lastMove) {
    squareStyles[pub.lastMove.from] = { background: 'rgba(217, 164, 65, 0.28)' }
    squareStyles[pub.lastMove.to] = { background: 'rgba(217, 164, 65, 0.42)' }
  }

  const connectionOf = (id: string) =>
    players.find((p) => p.id === id)?.connected ?? true

  const opponentColor: ChessColor = orientation === 'white' ? 'b' : 'w'
  const bottomColor: ChessColor = orientation === 'white' ? 'w' : 'b'

  const movePairs: [string, string | undefined][] = []
  for (let i = 0; i < pub.moves.length; i += 2) {
    movePairs.push([pub.moves[i], pub.moves[i + 1]])
  }

  const resultText = pub.result
    ? pub.result.winner === null
      ? `무승부 — ${pub.result.reason}`
      : `${pub.result.winner === 'w' ? '백' : '흑'} (${pub.players[pub.result.winner].nickname}) 승리 — ${pub.result.reason}`
    : null

  return (
    <div className="chess">
      <div className="chess-board-col">
        <PlayerBar
          color={opponentColor}
          state={pub}
          connected={connectionOf(pub.players[opponentColor].id)}
        />
        <div className="chess-board-wrap" ref={ref}>
          {width > 0 && (
            <Chessboard
              id="salon-board"
              position={pub.fen}
              onPieceDrop={onPieceDrop}
              boardOrientation={orientation}
              boardWidth={width}
              arePiecesDraggable={isMyTurn}
              customSquareStyles={squareStyles}
              customDarkSquareStyle={{ backgroundColor: '#3d5646' }}
              customLightSquareStyle={{ backgroundColor: '#d9cfae' }}
              customBoardStyle={{
                borderRadius: '10px',
                boxShadow: '0 18px 50px rgba(0,0,0,.5)',
              }}
              animationDuration={180}
            />
          )}
        </div>
        <PlayerBar
          color={bottomColor}
          state={pub}
          connected={connectionOf(pub.players[bottomColor].id)}
        />
      </div>

      <aside className="chess-side panel">
        <div className="chess-status">
          {pub.pausedFor ? (
            <span className="chess-result-text">
              {pub.players.w.id === pub.pausedFor ? pub.players.w.nickname : pub.players.b.nickname} 님의 재접속을 기다리는 중…
            </span>
          ) : pub.result ? (
            <span className="chess-result-text">{resultText}</span>
          ) : (
            <>
              <span className={`chess-turn-dot ${pub.turn}`} aria-hidden />
              {pub.turn === 'w' ? '백' : '흑'} 차례
              {pub.inCheck && <span className="chip-tag red">체크!</span>}
              {myColor === null && <span className="chip-tag">관전 중</span>}
            </>
          )}
        </div>

        {pub.drawOfferBy && !pub.result && (
          <div className="chess-draw-banner">
            {pub.drawOfferBy === myColor ? (
              <span>무승부를 제안했습니다. 상대의 응답 대기 중…</span>
            ) : (
              <>
                <span>
                  {pub.players[pub.drawOfferBy].nickname} 님의 무승부 제안
                </span>
                {myColor && (
                  <div className="chess-draw-actions">
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => sendIntent({ type: 'ACCEPT_DRAW' })}
                    >
                      수락
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => sendIntent({ type: 'DECLINE_DRAW' })}
                    >
                      거절
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="chess-moves">
          {movePairs.length === 0 && (
            <span className="chess-moves-empty">아직 수가 없습니다</span>
          )}
          <ol>
            {movePairs.map(([w, b], i) => (
              <li key={i}>
                <span className="chess-move-no">{i + 1}.</span>
                <span className="mono">{w}</span>
                <span className="mono">{b ?? ''}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="chess-actions">
          {myColor && !pub.result && (
            <>
              <button
                className="btn btn-sm"
                disabled={!!pub.drawOfferBy}
                onClick={() => sendIntent({ type: 'OFFER_DRAW' })}
              >
                무승부 제안
              </button>
              <button
                className="btn btn-sm btn-danger"
                onClick={() => {
                  if (window.confirm('기권하시겠어요?')) {
                    sendIntent({ type: 'RESIGN' })
                  }
                }}
              >
                기권
              </button>
            </>
          )}
          {pub.result && role === 'host' && (
            <button className="btn btn-primary" onClick={hostEndGame}>
              로비로 돌아가기
            </button>
          )}
        </div>
      </aside>
    </div>
  )
}

function PlayerBar({
  color,
  state,
  connected,
}: {
  color: ChessColor
  state: ChessPublicState
  connected: boolean
}) {
  const player = state.players[color]
  const active = state.turn === color && !state.result
  return (
    <div className={`chess-player ${active ? 'active' : ''}`}>
      <span className={`chess-turn-dot ${color}`} aria-hidden />
      <span className="chess-player-name">{player.nickname}</span>
      <span className="chip-tag">{color === 'w' ? '백' : '흑'}</span>
      {!connected && <span className="chip-tag red">연결 끊김</span>}
    </div>
  )
}

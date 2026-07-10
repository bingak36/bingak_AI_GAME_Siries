import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Chat } from '../components/Chat'
import { WaitingRoom } from '../components/WaitingRoom'
import { ChessGame } from '../games/chess/ChessGame'
import { PokerGame } from '../games/poker/PokerGame'
import { ConnectError } from '../net/guest'
import { useRoomStore } from '../store/room-store'
import {
  guestReconnect,
  hostEndGame,
  joinRoomAsGuest,
  leaveRoom,
  showToast,
} from '../store/session-controller'
import './room.css'

const CODE_RE = /^[A-Z2-9]{6}$/

export function RoomPage() {
  const { code: rawCode } = useParams()
  const code = (rawCode ?? '').toUpperCase()
  const roomCode = useRoomStore((s) => s.roomCode)
  const connection = useRoomStore((s) => s.connection)

  const inRoom = roomCode === code && connection !== 'idle'

  if (!CODE_RE.test(code)) {
    return (
      <div className="room-gate">
        <div className="panel overlay-card">
          <h2>잘못된 방 코드</h2>
          <p>방 코드는 6자리 영문/숫자입니다.</p>
          <Link to="/" className="btn btn-primary">
            홈으로
          </Link>
        </div>
      </div>
    )
  }

  if (!inRoom) return <JoinGate code={code} />
  return <RoomView />
}

function JoinGate({ code }: { code: string }) {
  const savedNickname = useRoomStore((s) => s.nickname)
  const [nickname, setNickname] = useState(savedNickname)
  const [busy, setBusy] = useState(false)

  async function handleJoin() {
    const clean = nickname.trim()
    if (!clean || busy) return
    setBusy(true)
    try {
      await joinRoomAsGuest(code, clean)
    } catch (err) {
      if (err instanceof ConnectError && err.code === 'ROOM_NOT_FOUND') {
        showToast('존재하지 않거나 만료된 방입니다.')
      } else if (err instanceof ConnectError && err.code === 'ROOM_CLOSED') {
        showToast('방장이 이미 방을 닫았습니다.')
      } else {
        showToast('접속에 실패했습니다. 방장이 방을 열어두었는지 확인해주세요.')
      }
      setBusy(false)
    }
  }

  return (
    <div className="room-gate">
      <div className="panel overlay-card">
        <div className="gate-code mono">{code}</div>
        <h2>테이블 입장</h2>
        <p>닉네임을 정하고 입장하세요.</p>
        <div className="gate-form">
          <input
            value={nickname}
            aria-label="닉네임"
            maxLength={20}
            placeholder="닉네임"
            onChange={(e) => setNickname(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleJoin()}
            autoFocus
          />
          <button
            className="btn btn-primary"
            disabled={!nickname.trim() || busy}
            onClick={handleJoin}
          >
            {busy ? <span className="spinner" /> : '입장'}
          </button>
        </div>
        <Link to="/" className="btn btn-ghost btn-sm gate-back">
          ← 홈으로
        </Link>
      </div>
    </div>
  )
}

function RoomView() {
  const navigate = useNavigate()
  const role = useRoomStore((s) => s.role)
  const phase = useRoomStore((s) => s.phase)
  const game = useRoomStore((s) => s.game)
  const connection = useRoomStore((s) => s.connection)
  const closedReason = useRoomStore((s) => s.closedReason)
  const roomCode = useRoomStore((s) => s.roomCode)!
  const players = useRoomStore((s) => s.players)
  const [reconnecting, setReconnecting] = useState(false)

  // 방장이 페이지를 벗어나면 방이 사라짐 — 이탈 경고
  useEffect(() => {
    if (role !== 'host') return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [role])

  function handleLeave() {
    const msg =
      role === 'host'
        ? '방을 닫으면 모든 참가자의 연결이 끊깁니다. 나가시겠어요?'
        : '방에서 나가시겠어요?'
    if (!window.confirm(msg)) return
    leaveRoom()
    navigate('/')
  }

  function handleEndGame() {
    if (window.confirm('진행 중인 게임을 끝내고 로비로 돌아갈까요?')) {
      hostEndGame()
    }
  }

  async function handleReconnect() {
    setReconnecting(true)
    await guestReconnect()
    setReconnecting(false)
  }

  function copy(text: string, label: string) {
    navigator.clipboard
      .writeText(text)
      .then(() => showToast(`${label}를 복사했습니다.`))
      .catch(() => showToast('복사에 실패했습니다.'))
  }

  const connectedCount = players.filter((p) => p.connected).length

  return (
    <div className="room">
      <header className="room-header">
        <div className="room-header-left">
          <Link to="/" className="room-logo" onClick={(e) => e.preventDefault()}>
            빙각 살롱
          </Link>
          <button
            className="room-code-chip mono"
            title="초대 링크 복사"
            onClick={() => copy(window.location.href, '초대 링크')}
          >
            {roomCode} <span aria-hidden>⧉</span>
          </button>
          <span className="chip-tag">{connectedCount}명 접속</span>
          {role === 'host' && <span className="chip-tag gold">방장 · 서버</span>}
        </div>
        <div className="room-header-right">
          {role === 'host' && phase === 'playing' && (
            <button className="btn btn-sm" onClick={handleEndGame}>
              게임 종료
            </button>
          )}
          <button className="btn btn-ghost btn-sm" onClick={handleLeave}>
            나가기
          </button>
        </div>
      </header>

      <div className="room-body">
        <main className="room-main">
          {phase === 'lobby' && <WaitingRoom />}
          {phase === 'playing' && game === 'chess' && <ChessGame />}
          {phase === 'playing' && game === 'poker' && <PokerGame />}
        </main>
        <aside className="room-aside">
          <Chat />
        </aside>
      </div>

      {connection === 'lost' && role === 'guest' && (
        <div className="overlay">
          <div className="panel overlay-card">
            <h2>연결이 끊겼습니다</h2>
            <p>방장과의 연결이 끊겼습니다. 다시 연결을 시도해보세요.</p>
            <div className="overlay-actions">
              <button
                className="btn btn-primary"
                disabled={reconnecting}
                onClick={handleReconnect}
              >
                {reconnecting ? <span className="spinner" /> : '다시 연결'}
              </button>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  leaveRoom()
                  navigate('/')
                }}
              >
                나가기
              </button>
            </div>
          </div>
        </div>
      )}

      {connection === 'closed' && (
        <div className="overlay">
          <div className="panel overlay-card">
            <h2>방이 닫혔습니다</h2>
            <p>{closedReason ?? '방장이 방을 닫았습니다.'}</p>
            <button
              className="btn btn-primary"
              onClick={() => {
                leaveRoom()
                navigate('/')
              }}
            >
              홈으로
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

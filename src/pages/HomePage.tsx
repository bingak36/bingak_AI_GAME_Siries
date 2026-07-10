import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { GAME_META } from '../game/registry'
import { ConnectError } from '../net/guest'
import { showToast, createRoomAsHost, joinRoomAsGuest } from '../store/session-controller'
import { useRoomStore } from '../store/room-store'
import './home.css'

export function HomePage() {
  const navigate = useNavigate()
  const savedNickname = useRoomStore((s) => s.nickname)
  const [nickname, setNickname] = useState(savedNickname)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<'create' | 'join' | null>(null)

  const validNickname = nickname.trim().length >= 1

  async function handleCreate() {
    if (!validNickname || busy) return
    setBusy('create')
    try {
      const roomCode = await createRoomAsHost(nickname.trim())
      navigate(`/room/${roomCode}`)
    } catch {
      showToast('방 생성에 실패했습니다. 잠시 후 다시 시도해주세요.')
      setBusy(null)
    }
  }

  async function handleJoin(e: FormEvent) {
    e.preventDefault()
    const clean = code.trim().toUpperCase()
    if (!validNickname || clean.length !== 6 || busy) return
    setBusy('join')
    try {
      await joinRoomAsGuest(clean, nickname.trim())
      navigate(`/room/${clean}`)
    } catch (err) {
      if (err instanceof ConnectError && err.code === 'ROOM_NOT_FOUND') {
        showToast('존재하지 않는 방 코드입니다.')
      } else if (err instanceof ConnectError && err.code === 'ROOM_CLOSED') {
        showToast('방장이 이미 방을 닫았습니다.')
      } else {
        showToast('접속에 실패했습니다. 방장이 방을 열어두었는지 확인해주세요.')
      }
      setBusy(null)
    }
  }

  return (
    <div className="home">
      <header className="home-hero">
        <div className="home-suits" aria-hidden>
          ♠ ♥ ♞ ♦ ♣
        </div>
        <h1 className="home-title">빙각 살롱</h1>
        <p className="home-sub">
          서버 없는 심야 보드게임 테이블 — 방장이 곧 서버가 됩니다
        </p>
      </header>

      <main className="home-main">
        <div className="home-nickname panel">
          <label htmlFor="nickname">닉네임</label>
          <input
            id="nickname"
            value={nickname}
            maxLength={20}
            placeholder="테이블에서 쓸 이름"
            onChange={(e) => setNickname(e.target.value)}
            autoFocus={!savedNickname}
          />
        </div>

        <div className="home-actions">
          <section className="home-card panel">
            <h2>새 테이블 열기</h2>
            <p>방을 만들면 6자리 초대 코드가 발급됩니다. 당신의 브라우저가 게임 서버가 됩니다.</p>
            <button
              className="btn btn-primary btn-lg"
              disabled={!validNickname || busy !== null}
              onClick={handleCreate}
            >
              {busy === 'create' ? <span className="spinner" /> : '방 만들기'}
            </button>
          </section>

          <section className="home-card panel">
            <h2>테이블 합류</h2>
            <p>방장에게 받은 초대 코드를 입력하세요. 다른 네트워크에서도 접속됩니다.</p>
            <form className="home-join" onSubmit={handleJoin}>
              <input
                className="mono home-code-input"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="ABC123"
                maxLength={6}
                aria-label="방 코드"
              />
              <button
                type="submit"
                className="btn btn-lg"
                disabled={!validNickname || code.trim().length !== 6 || busy !== null}
              >
                {busy === 'join' ? <span className="spinner" /> : '참가'}
              </button>
            </form>
          </section>
        </div>

        <footer className="home-games">
          {Object.entries(GAME_META).map(([key, meta]) => (
            <span key={key} className="chip-tag gold">
              <span aria-hidden>{meta.icon}</span> {meta.name} · {meta.desc}
            </span>
          ))}
        </footer>
      </main>
    </div>
  )
}

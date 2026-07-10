import { useState } from 'react'
import { GAME_META, getEngine } from '../game/registry'
import { type GameType, validatePokerOptions } from '../net/protocol'
import { useRoomStore } from '../store/room-store'
import { hostStartGame, hostUpdateOptions, setReady, showToast } from '../store/session-controller'

const LIMITS = {
  startingChips: [100, 1_000_000],
  smallBlind: [1, 100_000],
  bigBlind: [2, 200_000],
  actionTimeoutSec: [5, 180],
} as const

function clampInteger(value: number, [min, max]: readonly [number, number]): number | null {
  if (!Number.isFinite(value)) return null
  return Math.max(min, Math.min(max, Math.floor(value)))
}

export function WaitingRoom() {
  const role = useRoomStore((state) => state.role)
  const selfId = useRoomStore((state) => state.selfId)
  const players = useRoomStore((state) => state.players)
  const options = useRoomStore((state) => state.options)
  const roomCode = useRoomStore((state) => state.roomCode)
  const [selected, setSelected] = useState<GameType>('chess')

  const isHost = role === 'host'
  const connected = players.filter((player) => player.connected)
  const self = players.find((player) => player.id === selfId)
  const engine = getEngine(selected)
  const optionsError = selected === 'poker' ? validatePokerOptions(options.poker) : null
  const everyoneReady = connected.length > 0 && connected.every((player) => player.ready)
  const canStart = connected.length >= engine.minPlayers && everyoneReady && !optionsError

  function copyInvite() {
    navigator.clipboard
      .writeText(`빙각 살롱에서 같이 게임해요! ${window.location.href}`)
      .then(() => showToast('초대 링크를 복사했습니다.'))
      .catch(() => showToast('복사에 실패했습니다.'))
  }

  function patchPoker(key: keyof typeof options.poker, value: number) {
    const nextValue = clampInteger(value, LIMITS[key])
    if (nextValue === null) return
    hostUpdateOptions({ ...options, poker: { ...options.poker, [key]: nextValue } })
  }

  return (
    <div className="waiting">
      <section className="panel waiting-players">
        <h3>참가자 {connected.length}명</h3>
        <ul>
          {players.map((player) => (
            <li key={player.id} className={player.connected ? '' : 'offline'}>
              <span className="waiting-avatar" aria-hidden>{player.nickname.slice(0, 1)}</span>
              <span className="waiting-name">{player.nickname}</span>
              {player.isHost && <span className="chip-tag gold">방장</span>}
              {player.connected && <span className={`chip-tag ${player.ready ? 'gold' : ''}`}>{player.ready ? '준비' : '대기'}</span>}
              {!player.connected && <span className="chip-tag red">연결 끊김</span>}
            </li>
          ))}
        </ul>
        <button className="btn btn-sm waiting-invite" onClick={copyInvite}>
          ⧉ 초대 링크 복사 <span className="mono">({roomCode})</span>
        </button>
        {self && (
          <button className="btn btn-sm waiting-ready" onClick={() => setReady(!self.ready)}>
            {self.ready ? '준비 취소' : '준비하기'}
          </button>
        )}
      </section>

      <section className="panel waiting-games">
        <h3>{isHost ? '게임 선택' : '게임 정보'}</h3>
        <div className="waiting-game-cards">
          {(Object.keys(GAME_META) as GameType[]).map((type) => {
            const meta = GAME_META[type]
            return (
              <button
                key={type}
                className={`waiting-game-card ${selected === type ? 'active' : ''}`}
                disabled={!isHost}
                onClick={() => setSelected(type)}
              >
                <span className="waiting-game-icon" aria-hidden>{meta.icon}</span>
                <span className="waiting-game-name">{meta.name}</span>
                <span className="waiting-game-desc">{meta.desc}</span>
              </button>
            )
          })}
        </div>

        {selected === 'poker' && (
          <div className="waiting-options">
            <label>시작 칩<input type="number" min={100} max={1_000_000} step={100} value={options.poker.startingChips} disabled={!isHost} onChange={(event) => patchPoker('startingChips', Number(event.target.value))} /></label>
            <label>스몰 블라인드<input type="number" min={1} max={100_000} value={options.poker.smallBlind} disabled={!isHost} onChange={(event) => patchPoker('smallBlind', Number(event.target.value))} /></label>
            <label>빅 블라인드<input type="number" min={2} max={200_000} value={options.poker.bigBlind} disabled={!isHost} onChange={(event) => patchPoker('bigBlind', Number(event.target.value))} /></label>
            <label>행동 제한(초)<input type="number" min={5} max={180} value={options.poker.actionTimeoutSec} disabled={!isHost} onChange={(event) => patchPoker('actionTimeoutSec', Number(event.target.value))} /></label>
          </div>
        )}

        {selected === 'chess' && isHost && (
          <div className="waiting-options">
            <label>내 색
              <select value={options.chess.hostColor} onChange={(event) => hostUpdateOptions({ ...options, chess: { hostColor: event.target.value as 'random' | 'w' | 'b' } })}>
                <option value="random">랜덤</option><option value="w">백</option><option value="b">흑</option>
              </select>
            </label>
          </div>
        )}

        {isHost ? (
          <div className="waiting-start">
            {optionsError && <p className="waiting-hint">{optionsError}</p>}
            {!everyoneReady && <p className="waiting-hint">방장을 포함한 모든 참가자가 준비해야 합니다.</p>}
            {connected.length < engine.minPlayers && <p className="waiting-hint">{GAME_META[selected].name}은(는) 최소 {engine.minPlayers}명이 필요합니다.</p>}
            {selected === 'chess' && connected.length > 2 && <p className="waiting-hint">체스는 방장과 첫 입장자가 대국하고, 나머지는 관전합니다.</p>}
            <button className="btn btn-primary btn-lg" disabled={!canStart} onClick={() => hostStartGame(selected)}>{GAME_META[selected].name} 시작</button>
          </div>
        ) : (
          <p className="waiting-hint">준비 후 방장이 게임을 시작하길 기다리는 중…</p>
        )}
      </section>
    </div>
  )
}
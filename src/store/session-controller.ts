// 세션 컨트롤러 — net 계층(Host/GuestSession)과 스토어, 게임 러너를 잇는 접착층.
// React 밖에서 살아있는 싱글턴 모듈이다.

import { GameRunner } from '../game/runner'
import { getEngine } from '../game/registry'
import type { EnginePlayer } from '../game/types'
import { GuestSession, type GuestStatus } from '../net/guest'
import { HOST_ID, HostSession, type HostEvents } from '../net/host'
import {
  MAX_CHAT_LENGTH,
  type ChatEntry,
  type GameType,
  type PlayerInfo,
  type RoomOptions,
  type RoomStateInfo,
  type ServerMessage,
  validatePokerOptions,
} from '../net/protocol'
import { randomPeerId, randomSignalToken } from '../net/webrtc'
import { initialRoomState, saveNickname, useRoomStore } from './room-store'

let hostSession: HostSession | null = null
let guestSession: GuestSession | null = null
let runner: GameRunner | null = null
let toastSeq = 0

function setState(partial: Partial<ReturnType<typeof useRoomStore.getState>>) {
  useRoomStore.setState(partial)
}

export function showToast(text: string) {
  const id = ++toastSeq
  setState({ toast: { id, text } })
  setTimeout(() => {
    if (useRoomStore.getState().toast?.id === id) setState({ toast: null })
  }, 4000)
}

function appendChat(entry: ChatEntry) {
  const chat = useRoomStore.getState().chat
  setState({ chat: [...chat.slice(-199), entry] })
}

// ── 방장 측 ──────────────────────────────────────────────────────────

function roomStateInfo(): RoomStateInfo {
  const st = useRoomStore.getState()
  return {
    players: st.players,
    phase: st.phase,
    game: st.game,
    options: st.options,
  }
}

function broadcastRoomState() {
  hostSession?.broadcast({ t: 'ROOM_STATE', room: roomStateInfo() })
}

function systemChat(text: string) {
  const entry: ChatEntry = { from: 'system', nickname: '알림', text, ts: Date.now() }
  appendChat(entry)
  hostSession?.broadcast({ t: 'CHAT', entry })
}

function hostChat(from: string, nickname: string, text: string) {
  const clean = text.trim().slice(0, MAX_CHAT_LENGTH)
  if (!clean) return
  const entry: ChatEntry = { from, nickname, text: clean, ts: Date.now() }
  appendChat(entry)
  hostSession?.broadcast({ t: 'CHAT', entry })
}

function hostEvents(): HostEvents {
  return {
    onGuestJoined(guestId, nickname, _rejoin) {
      const st = useRoomStore.getState()
      const existing = st.players.find((p) => p.id === guestId)
      let players: PlayerInfo[]
      let joinedPlayer: PlayerInfo
      if (existing) {
        joinedPlayer = {
          ...existing,
          connected: true,
          nickname,
          ready: st.phase === 'lobby' ? false : existing.ready,
        }
        players = st.players.map((p) => (p.id === guestId ? joinedPlayer : p))
      } else {
        joinedPlayer = {
          id: guestId,
          nickname,
          seat: st.players.length,
          connected: true,
          ready: false,
          isHost: false,
          role: st.phase === 'playing' ? 'spectator' : 'player',
        }
        players = [...st.players, joinedPlayer]
      }
      setState({ players })
      if (existing) runner?.playerReconnected(guestId)

      hostSession!.sendTo(guestId, {
        t: 'WELCOME',
        selfId: guestId,
        roomCode: hostSession!.roomCode,
      })
      broadcastRoomState()

      // 게임 진행 중이면 현재 상태를 바로 전달 (재접속/관전 대응)
      const cur = useRoomStore.getState()
      if (runner && cur.game) {
        hostSession!.sendTo(guestId, {
          t: 'STATE',
          game: cur.game,
          state: runner.currentPublicView(),
        })
        if (joinedPlayer.role === 'player') runner.pushViewsTo(guestId)
      }
      systemChat(
        existing
          ? `${nickname} 님이 다시 접속했습니다.`
          : `${nickname} 님이 입장했습니다.`,
      )
    },

    onGuestReady(guestId, ready) {
      const st = useRoomStore.getState()
      if (st.phase !== 'lobby') return
      const player = st.players.find((p) => p.id === guestId)
      if (!player || !player.connected) return
      setState({ players: st.players.map((p) => (p.id === guestId ? { ...p, ready } : p)) })
      broadcastRoomState()
    },

    onGuestLeft(guestId) {
      const st = useRoomStore.getState()
      const player = st.players.find((p) => p.id === guestId)
      if (!player) return
      setState({
        players: st.players.map((p) =>
          p.id === guestId ? { ...p, connected: false, ready: false } : p,
        ),
      })
      broadcastRoomState()
      systemChat(`${player.nickname} 님의 연결이 끊겼습니다.`)
      runner?.playerDisconnected(guestId)
    },

    onIntent(guestId, intent) {
      if (!runner) {
        hostSession!.sendTo(guestId, {
          t: 'ERROR',
          code: 'NO_GAME',
          message: '진행 중인 게임이 없습니다.',
        })
        return
      }
      // 방장 전용 제어 인텐트 차단
      if (
        typeof intent === 'object' &&
        intent !== null &&
        ['REBUY', 'NEXT_HAND'].includes((intent as { type?: string }).type ?? '')
      ) {
        hostSession!.sendTo(guestId, {
          t: 'ERROR',
          code: 'HOST_ONLY',
          message: '방장만 할 수 있는 동작입니다.',
        })
        return
      }
      const err = runner.apply(guestId, intent)
      if (err) {
        hostSession!.sendTo(guestId, {
          t: 'ERROR',
          code: 'INTENT_REJECTED',
          message: err,
        })
      }
    },

    onChat(guestId, text) {
      const player = useRoomStore.getState().players.find((p) => p.id === guestId)
      if (player) hostChat(guestId, player.nickname, text)
    },
  }
}

export async function createRoomAsHost(nickname: string): Promise<string> {
  leaveRoom()
  saveNickname(nickname)
  setState({
    ...initialRoomState,
    nickname,
    role: 'host',
    selfId: HOST_ID,
    connection: 'connecting',
    players: [
      {
        id: HOST_ID,
        nickname,
        seat: 0,
        connected: true,
        ready: false,
        isHost: true,
        role: 'player',
      },
    ],
  })
  try {
    hostSession = await HostSession.create(hostEvents())
  } catch (e) {
    setState({ connection: 'idle', role: null })
    throw e
  }
  setState({ roomCode: hostSession.roomCode, connection: 'connected' })
  return hostSession.roomCode
}

export function hostStartGame(game: GameType) {
  const st = useRoomStore.getState()
  if (st.role !== 'host' || st.phase !== 'lobby' || runner) return
  const engine = getEngine(game)
  const optionError = game === 'poker' ? validatePokerOptions(st.options.poker) : null
  if (optionError) {
    showToast(optionError)
    return
  }
  const candidates = st.players.filter((p) => p.connected)
  if (candidates.length < engine.minPlayers) {
    showToast(`${engine.minPlayers}명 이상이 필요합니다.`)
    return
  }
  // 방장 우선 + 입장 순서대로 좌석 배정, 정원 초과는 관전
  const seated = candidates.slice(0, engine.maxPlayers)
  const seatedIds = new Set(seated.map((p) => p.id))
  const players = st.players.map((p) => ({
    ...p,
    role: (seatedIds.has(p.id) ? 'player' : 'spectator') as PlayerInfo['role'],
  }))
  const enginePlayers: EnginePlayer[] = seated.map((p) => ({
    id: p.id,
    nickname: p.nickname,
  }))

  try {
    runner = new GameRunner(engine, enginePlayers, st.options, {
      pushPublic(state) {
        const cur = useRoomStore.getState()
        setState({ publicState: state })
        if (cur.game) {
          hostSession?.broadcast({ t: 'STATE', game: cur.game, state })
        }
      },
      pushPrivate(playerId, state) {
        if (state === null || state === undefined) return
        const cur = useRoomStore.getState()
        if (!cur.game) return
        if (playerId === HOST_ID) {
          setState({ privateState: state })
        } else {
          hostSession?.sendTo(playerId, { t: 'PRIVATE_STATE', game: cur.game, state })
        }
      },
    })
  } catch (e) {
    runner = null
    showToast(e instanceof Error ? e.message : '게임을 시작할 수 없습니다.')
    return
  }

  setState({ phase: 'playing', game, players, publicState: null, privateState: null })
  broadcastRoomState()
  runner.start()
  const spectators = candidates.length - seated.length
  systemChat(
    `게임 시작! (${engine.type === 'chess' ? '체스' : '텍사스 홀덤'})` +
      (spectators > 0 ? ` — ${spectators}명은 관전합니다.` : ''),
  )
}

export function hostEndGame() {
  const st = useRoomStore.getState()
  if (st.role !== 'host') return
  runner?.stop()
  runner = null
  setState({
    phase: 'lobby',
    game: null,
    publicState: null,
    privateState: null,
    players: st.players.map((p) => ({ ...p, role: 'player' as const, ready: false })),
  })
  broadcastRoomState()
  systemChat('로비로 돌아왔습니다.')
}

export function hostUpdateOptions(options: RoomOptions) {
  const st = useRoomStore.getState()
  if (st.role !== 'host' || st.phase !== 'lobby') return
  setState({ options })
  broadcastRoomState()
}

// ── 게스트 측 ────────────────────────────────────────────────────────

function guestOnMessage(msg: ServerMessage) {
  switch (msg.t) {
    case 'WELCOME':
      return
    case 'ROOM_STATE': {
      const patch: Record<string, unknown> = {
        players: msg.room.players,
        phase: msg.room.phase,
        game: msg.room.game,
        options: msg.room.options,
      }
      if (msg.room.phase === 'lobby') {
        patch.publicState = null
        patch.privateState = null
      }
      setState(patch)
      return
    }
    case 'STATE':
      setState({ game: msg.game, publicState: msg.state })
      return
    case 'PRIVATE_STATE':
      setState({ privateState: msg.state })
      return
    case 'CHAT':
      appendChat(msg.entry)
      return
    case 'ERROR':
      showToast(msg.message)
      return
    case 'ROOM_CLOSED':
      setState({ connection: 'closed', closedReason: msg.reason })
      guestSession?.close()
      return
    case 'PONG':
      return
  }
}

function guestOnStatus(status: GuestStatus) {
  const map: Record<GuestStatus, 'connecting' | 'connected' | 'lost' | 'closed'> = {
    connecting: 'connecting',
    connected: 'connected',
    lost: 'lost',
    closed: 'closed',
  }
  const cur = useRoomStore.getState().connection
  if (cur === 'closed') return // ROOM_CLOSED가 우선
  setState({ connection: map[status] })
}

function guestSignalTokenForRoom(code: string): string {
  const key = `bingak:signal-token:${code}`
  try {
    const saved = sessionStorage.getItem(key)
    if (saved) return saved
    const token = randomSignalToken()
    sessionStorage.setItem(key, token)
    return token
  } catch {
    return randomSignalToken()
  }
}

function guestIdForRoom(code: string): string {
  const key = `bingak:peer:${code}`
  try {
    const saved = sessionStorage.getItem(key)
    if (saved) return saved
    const id = randomPeerId('g')
    sessionStorage.setItem(key, id)
    return id
  } catch {
    return randomPeerId('g')
  }
}

export async function joinRoomAsGuest(code: string, nickname: string): Promise<void> {
  leaveRoom()
  saveNickname(nickname)
  const selfId = guestIdForRoom(code)
  const signalToken = guestSignalTokenForRoom(code)
  setState({
    ...initialRoomState,
    nickname,
    role: 'guest',
    selfId,
    roomCode: code,
    connection: 'connecting',
  })
  guestSession = new GuestSession(code, selfId, signalToken, nickname, {
    onMessage: guestOnMessage,
    onStatus: guestOnStatus,
  })
  try {
    await guestSession.connect()
  } catch (e) {
    guestSession.close()
    guestSession = null
    setState({ connection: 'idle', role: null, roomCode: null })
    throw e
  }
}

export async function guestReconnect(): Promise<void> {
  const st = useRoomStore.getState()
  if (!guestSession || st.role !== 'guest') return
  setState({ connection: 'connecting' })
  try {
    await guestSession.reconnect()
  } catch {
    setState({ connection: 'lost' })
    showToast('재접속에 실패했습니다. 잠시 후 다시 시도해주세요.')
  }
}

// ── 공용 동작 ────────────────────────────────────────────────────────

export function sendChat(text: string) {
  const st = useRoomStore.getState()
  if (st.role === 'host') {
    hostChat(HOST_ID, st.nickname, text)
  } else if (st.role === 'guest') {
    guestSession?.sendChat(text.trim().slice(0, MAX_CHAT_LENGTH))
  }
}

export function sendIntent(intent: unknown) {
  const st = useRoomStore.getState()
  if (st.role === 'host') {
    if (!runner) return
    const err = runner.apply(HOST_ID, intent)
    if (err) showToast(err)
  } else if (st.role === 'guest' && typeof intent === 'object' && intent !== null && !Array.isArray(intent)) {
    guestSession?.sendIntent(intent as Record<string, unknown>)
  }
}

export function setReady(ready: boolean) {
  const st = useRoomStore.getState()
  if (st.phase !== 'lobby' || !st.selfId) return
  if (st.role === 'host') {
    setState({ players: st.players.map((p) => (p.id === HOST_ID ? { ...p, ready } : p)) })
    broadcastRoomState()
  } else if (st.role === 'guest') {
    guestSession?.sendReady(ready)
  }
}

/** 방장 전용: 파산자 리바이 */
export function hostRebuy(playerId: string) {
  const st = useRoomStore.getState()
  if (st.role !== 'host' || !runner) return
  const err = runner.apply(HOST_ID, { type: 'REBUY', playerId })
  if (err) showToast(err)
}

export function leaveRoom() {
  runner?.stop()
  runner = null
  hostSession?.close()
  hostSession = null
  guestSession?.close()
  guestSession = null
  const nickname = useRoomStore.getState().nickname
  useRoomStore.setState({ ...initialRoomState, nickname })
}

export function isHosting(): boolean {
  return hostSession !== null
}

// 개발 모드 전용: E2E 테스트가 게임 인텐트를 직접 주입할 수 있는 훅
if (import.meta.env.DEV && typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__bingak = {
    sendIntent,
    getState: () => useRoomStore.getState(),
  }
}

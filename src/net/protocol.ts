// P2P DataChannel 위로 오가는 메시지 프로토콜.

export type GameType = 'chess' | 'poker'

export interface PlayerInfo {
  id: string
  nickname: string
  seat: number
  connected: boolean
  ready: boolean
  isHost: boolean
  /** 게임 진행 중 입장한 유저는 관전자 */
  role: 'player' | 'spectator'
}

export interface ChessOptions {
  hostColor: 'random' | 'w' | 'b'
}

export interface PokerOptions {
  startingChips: number
  smallBlind: number
  bigBlind: number
  actionTimeoutSec: number
}

export interface RoomOptions {
  chess: ChessOptions
  poker: PokerOptions
}

export const DEFAULT_ROOM_OPTIONS: RoomOptions = {
  chess: { hostColor: 'random' },
  poker: { startingChips: 10_000, smallBlind: 50, bigBlind: 100, actionTimeoutSec: 30 },
}

export function validatePokerOptions(options: PokerOptions): string | null {
  const { startingChips, smallBlind, bigBlind, actionTimeoutSec } = options
  if (!Number.isInteger(startingChips) || startingChips < 100 || startingChips > 1_000_000) {
    return '시작 칩은 100~1,000,000 사이의 정수여야 합니다.'
  }
  if (!Number.isInteger(smallBlind) || smallBlind < 1 || smallBlind > 100_000) {
    return '스몰 블라인드는 1~100,000 사이의 정수여야 합니다.'
  }
  if (!Number.isInteger(bigBlind) || bigBlind < smallBlind * 2 || bigBlind > 200_000) {
    return '빅 블라인드는 스몰 블라인드의 2배 이상이어야 합니다.'
  }
  if (startingChips < bigBlind) return '시작 칩은 빅 블라인드 이상이어야 합니다.'
  if (!Number.isInteger(actionTimeoutSec) || actionTimeoutSec < 5 || actionTimeoutSec > 180) {
    return '행동 제한시간은 5~180초 사이여야 합니다.'
  }
  return null
}

export function validateRoomOptions(options: RoomOptions): string | null {
  if (!['random', 'w', 'b'].includes(options.chess.hostColor)) return '체스 색상 설정이 올바르지 않습니다.'
  return validatePokerOptions(options.poker)
}

export interface RoomStateInfo {
  players: PlayerInfo[]
  phase: 'lobby' | 'playing'
  game: GameType | null
  options: RoomOptions
}

export interface ChatEntry {
  from: string
  nickname: string
  text: string
  ts: number
}

export type ClientMessage =
  | { t: 'JOIN'; nickname: string }
  | { t: 'READY'; ready: boolean }
  | { t: 'INTENT'; intent: Record<string, unknown> }
  | { t: 'CHAT'; text: string }
  | { t: 'PING'; ts: number }

export type ServerMessage =
  | { t: 'WELCOME'; selfId: string; roomCode: string }
  | { t: 'ROOM_STATE'; room: RoomStateInfo }
  | { t: 'STATE'; game: GameType; state: unknown }
  | { t: 'PRIVATE_STATE'; game: GameType; state: unknown }
  | { t: 'CHAT'; entry: ChatEntry }
  | { t: 'ERROR'; code: string; message: string }
  | { t: 'ROOM_CLOSED'; reason: string }
  | { t: 'PONG'; ts: number }

export const MAX_CHAT_LENGTH = 300
export const MAX_NICKNAME_LENGTH = 20

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isGameType(value: unknown): value is GameType {
  return value === 'chess' || value === 'poker'
}

export function encode(msg: ClientMessage | ServerMessage): string {
  return JSON.stringify(msg)
}

export function parseClientMessage(raw: unknown): ClientMessage | null {
  if (typeof raw !== 'string' || raw.length > 16_384) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (!isRecord(value) || typeof value.t !== 'string') return null
    switch (value.t) {
      case 'JOIN':
        return typeof value.nickname === 'string' && value.nickname.trim().length > 0
          ? { t: 'JOIN', nickname: value.nickname.slice(0, MAX_NICKNAME_LENGTH) }
          : null
      case 'READY':
        return typeof value.ready === 'boolean' ? { t: 'READY', ready: value.ready } : null
      case 'INTENT':
        return isRecord(value.intent) && typeof value.intent.type === 'string'
          ? { t: 'INTENT', intent: value.intent }
          : null
      case 'CHAT':
        return typeof value.text === 'string' && value.text.length <= MAX_CHAT_LENGTH
          ? { t: 'CHAT', text: value.text }
          : null
      case 'PING':
        return typeof value.ts === 'number' && Number.isFinite(value.ts)
          ? { t: 'PING', ts: value.ts }
          : null
      default:
        return null
    }
  } catch {
    return null
  }
}

export function parseServerMessage(raw: unknown): ServerMessage | null {
  if (typeof raw !== 'string' || raw.length > 1_000_000) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (!isRecord(value) || typeof value.t !== 'string') return null
    switch (value.t) {
      case 'WELCOME':
        return typeof value.selfId === 'string' && typeof value.roomCode === 'string'
          ? { t: 'WELCOME', selfId: value.selfId, roomCode: value.roomCode }
          : null
      case 'ROOM_STATE':
        return isRecord(value.room) ? { t: 'ROOM_STATE', room: value.room as unknown as RoomStateInfo } : null
      case 'STATE':
      case 'PRIVATE_STATE':
        return isGameType(value.game)
          ? { t: value.t, game: value.game, state: value.state }
          : null
      case 'CHAT': {
        const entry = value.entry
        return isRecord(entry) &&
          typeof entry.from === 'string' &&
          typeof entry.nickname === 'string' &&
          typeof entry.text === 'string' &&
          typeof entry.ts === 'number'
          ? { t: 'CHAT', entry: entry as unknown as ChatEntry }
          : null
      }
      case 'ERROR':
        return typeof value.code === 'string' && typeof value.message === 'string'
          ? { t: 'ERROR', code: value.code, message: value.message }
          : null
      case 'ROOM_CLOSED':
        return typeof value.reason === 'string' ? { t: 'ROOM_CLOSED', reason: value.reason } : null
      case 'PONG':
        return typeof value.ts === 'number' ? { t: 'PONG', ts: value.ts } : null
      default:
        return null
    }
  } catch {
    return null
  }
}
import { create } from 'zustand'
import {
  DEFAULT_ROOM_OPTIONS,
  type ChatEntry,
  type GameType,
  type PlayerInfo,
  type RoomOptions,
} from '../net/protocol'

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'lost'
  | 'closed'

export interface RoomStore {
  role: 'host' | 'guest' | null
  selfId: string | null
  nickname: string
  roomCode: string | null
  connection: ConnectionState
  closedReason: string | null

  players: PlayerInfo[]
  phase: 'lobby' | 'playing'
  game: GameType | null
  options: RoomOptions
  chat: ChatEntry[]

  publicState: unknown
  privateState: unknown

  toast: { id: number; text: string } | null
}

const NICKNAME_KEY = 'bingak:nickname'

export function loadNickname(): string {
  try {
    return localStorage.getItem(NICKNAME_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveNickname(nickname: string) {
  try {
    localStorage.setItem(NICKNAME_KEY, nickname)
  } catch {
    // localStorage 접근 불가(사생활 모드 등)는 무시
  }
}

export const initialRoomState = {
  role: null,
  selfId: null,
  roomCode: null,
  connection: 'idle' as ConnectionState,
  closedReason: null,
  players: [],
  phase: 'lobby' as const,
  game: null,
  options: DEFAULT_ROOM_OPTIONS,
  chat: [],
  publicState: null,
  privateState: null,
  toast: null,
}

export const useRoomStore = create<RoomStore>(() => ({
  ...initialRoomState,
  nickname: loadNickname(),
}))

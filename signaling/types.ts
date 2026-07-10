// 시그널링 계층 공용 타입.
// Vercel 서버리스 함수(api/)와 Vite 개발 서버 플러그인이 함께 사용한다.

export interface RoomRecord {
  code: string
  /** ?? ?? ??. API ??? ???? ???. */
  hostToken: string
  status: 'open' | 'closed'
  createdAt: number
}

export interface SignalMessage {
  /** 보낸 피어 ID ('host' 또는 게스트 ID) */
  from: string
  /** 받을 피어 ID */
  to: string
  kind: 'offer' | 'answer'
  sdp: string
  ts: number
}

/** 방 레코드 TTL (초) — 방 하나의 최대 수명 */
export const ROOM_TTL_SECONDS = 6 * 60 * 60
/** 시그널 메시지 TTL (초) — 연결 협상 중에만 잠시 존재 */
export const SIGNAL_TTL_SECONDS = 120

export interface SignalStore {
  /** ?? ??? ?? ?? ????. */
  createRoom(room: RoomRecord): Promise<boolean>
  getRoom(code: string): Promise<RoomRecord | null>
  closeRoom(code: string): Promise<void>
  /** ???? ?? ?? offer?? ?? ?? ??? ????. */
  registerGuestToken(code: string, peerId: string, token: string): Promise<boolean>
  isGuestTokenValid(code: string, peerId: string, token: string): Promise<boolean>
  pushSignal(code: string, msg: SignalMessage): Promise<void>
  /** to 앞으로 도착한 메시지를 모두 꺼내며 삭제한다 */
  popSignals(code: string, to: string): Promise<SignalMessage[]>
}

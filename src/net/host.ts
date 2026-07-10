// HostSession — 방장 브라우저에서 실행되는 서버 권위 트랜스포트.

import { encode, parseClientMessage, type ServerMessage } from './protocol'
import { apiCloseRoom, apiCreateRoom, apiPollSignals, apiSendSignal } from './signaling'
import { createPeerConnection, waitForIceComplete } from './webrtc'

export const HOST_ID = 'host'
const POLL_INTERVAL_MS = 2000
const CHANNEL_OPEN_TIMEOUT_MS = 30_000

interface GuestPeer {
  pc: RTCPeerConnection
  channel: RTCDataChannel | null
  joined: boolean
  nickname: string
  openTimer: ReturnType<typeof setTimeout> | null
}

export interface HostEvents {
  onGuestJoined(guestId: string, nickname: string, rejoin: boolean): void
  onGuestLeft(guestId: string): void
  onGuestReady(guestId: string, ready: boolean): void
  onIntent(guestId: string, intent: Record<string, unknown>): void
  onChat(guestId: string, text: string): void
}

export class HostSession {
  readonly selfId = HOST_ID
  private peers = new Map<string, GuestPeer>()
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private knownGuestIds = new Set<string>()

  private constructor(
    readonly roomCode: string,
    private readonly hostToken: string,
    private events: HostEvents,
  ) {}

  static async create(events: HostEvents): Promise<HostSession> {
    const room = await apiCreateRoom()
    const session = new HostSession(room.code, room.hostToken, events)
    session.schedulePoll(0)
    return session
  }

  private schedulePoll(delay: number) {
    if (this.closed) return
    this.pollTimer = setTimeout(() => void this.poll(), delay)
  }

  private async poll() {
    if (this.closed) return
    try {
      const signals = await apiPollSignals(this.roomCode, HOST_ID, this.hostToken)
      for (const signal of signals) {
        if (signal.kind === 'offer') void this.acceptOffer(signal.from, signal.sdp)
      }
    } catch {
      // 일시적인 시그널링 장애는 다음 폴링에서 재시도한다.
    }
    this.schedulePoll(POLL_INTERVAL_MS)
  }

  private async acceptOffer(guestId: string, sdp: string) {
    if (this.closed) return
    const existing = this.peers.get(guestId)
    if (existing) {
      // 이전 콜백이 새 피어를 제거하지 않도록 dropPeer는 피어 동일성까지 확인한다.
      existing.pc.close()
      this.peers.delete(guestId)
    }

    const pc = createPeerConnection()
    const peer: GuestPeer = { pc, channel: null, joined: false, nickname: '', openTimer: null }
    this.peers.set(guestId, peer)
    peer.openTimer = setTimeout(() => this.dropPeer(guestId, peer, false), CHANNEL_OPEN_TIMEOUT_MS)

    pc.ondatachannel = (event) => {
      peer.channel = event.channel
      event.channel.onmessage = (message) => this.handleMessage(guestId, peer, message.data)
      event.channel.onclose = () => this.dropPeer(guestId, peer, peer.joined)
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.dropPeer(guestId, peer, peer.joined)
      }
    }

    try {
      await pc.setRemoteDescription({ type: 'offer', sdp })
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      await waitForIceComplete(pc)
      await apiSendSignal(this.roomCode, this.hostToken, {
        from: HOST_ID,
        to: guestId,
        kind: 'answer',
        sdp: pc.localDescription!.sdp,
      })
    } catch {
      this.dropPeer(guestId, peer, false)
    }
  }

  private handleMessage(guestId: string, peer: GuestPeer, raw: unknown) {
    const message = parseClientMessage(raw)
    if (!message) return
    switch (message.t) {
      case 'JOIN': {
        if (peer.joined) return
        peer.joined = true
        peer.nickname = message.nickname.trim() || '플레이어'
        if (peer.openTimer) clearTimeout(peer.openTimer)
        peer.openTimer = null
        const rejoin = this.knownGuestIds.has(guestId)
        this.knownGuestIds.add(guestId)
        this.events.onGuestJoined(guestId, peer.nickname, rejoin)
        return
      }
      case 'READY':
        if (peer.joined) this.events.onGuestReady(guestId, message.ready)
        return
      case 'INTENT':
        if (peer.joined) this.events.onIntent(guestId, message.intent)
        return
      case 'CHAT':
        if (peer.joined) this.events.onChat(guestId, message.text)
        return
      case 'PING':
        this.sendTo(guestId, { t: 'PONG', ts: message.ts })
        return
    }
  }

  private dropPeer(guestId: string, peer: GuestPeer, wasJoined: boolean) {
    // 재접속 교체 중 이전 연결의 close 이벤트가 새 연결을 지우는 경쟁 조건을 막는다.
    if (this.peers.get(guestId) !== peer) return
    this.peers.delete(guestId)
    if (peer.openTimer) clearTimeout(peer.openTimer)
    peer.channel?.close()
    peer.pc.close()
    if (wasJoined && !this.closed) this.events.onGuestLeft(guestId)
  }

  sendTo(guestId: string, message: ServerMessage) {
    const peer = this.peers.get(guestId)
    if (peer?.channel?.readyState === 'open') peer.channel.send(encode(message))
  }

  broadcast(message: ServerMessage) {
    for (const [id, peer] of this.peers) if (peer.joined) this.sendTo(id, message)
  }

  close() {
    if (this.closed) return
    this.closed = true
    if (this.pollTimer) clearTimeout(this.pollTimer)
    void apiCloseRoom(this.roomCode, this.hostToken).catch(() => undefined)
    this.broadcast({ t: 'ROOM_CLOSED', reason: '방장이 방을 닫았습니다.' })
    // DataChannel 메시지가 전송 큐에 들어갈 짧은 시간을 보장한다.
    setTimeout(() => {
      for (const peer of this.peers.values()) {
        if (peer.openTimer) clearTimeout(peer.openTimer)
        peer.pc.close()
      }
      this.peers.clear()
    }, 150)
  }
}
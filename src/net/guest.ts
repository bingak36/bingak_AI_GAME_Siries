// GuestSession — 게스트 브라우저 연결 계층.

import { encode, parseServerMessage, type ClientMessage, type ServerMessage } from './protocol'
import { apiPollSignals, apiRoomStatus, apiSendSignal, SignalingError } from './signaling'
import { HOST_ID } from './host'
import { createPeerConnection, waitForIceComplete } from './webrtc'

const ANSWER_POLL_INTERVAL_MS = 1000
const ANSWER_POLL_MAX_TRIES = 30
const DISCONNECT_GRACE_MS = 5000

export type GuestStatus = 'connecting' | 'connected' | 'lost' | 'closed'

export interface GuestEvents {
  onStatus(status: GuestStatus): void
  onMessage(msg: ServerMessage): void
}

export class ConnectError extends Error {
  constructor(readonly code: 'ROOM_NOT_FOUND' | 'ROOM_CLOSED' | 'TIMEOUT' | 'FAILED') {
    super(code)
  }
}

export class GuestSession {
  private pc: RTCPeerConnection | null = null
  private channel: RTCDataChannel | null = null
  private status: GuestStatus = 'connecting'
  private disposed = false

  constructor(
    readonly roomCode: string,
    readonly selfId: string,
    private readonly signalToken: string,
    private nickname: string,
    private events: GuestEvents,
  ) {}

  private setStatus(status: GuestStatus) {
    if (this.status === status || this.disposed) return
    this.status = status
    this.events.onStatus(status)
  }

  async connect(): Promise<void> {
    this.setStatus('connecting')
    const roomStatus = await apiRoomStatus(this.roomCode)
    if (roomStatus === 'not_found') throw new ConnectError('ROOM_NOT_FOUND')
    if (roomStatus === 'closed') throw new ConnectError('ROOM_CLOSED')

    this.cleanupPeer()
    const pc = createPeerConnection()
    this.pc = pc
    const channel = pc.createDataChannel('game', { ordered: true })
    this.channel = channel

    channel.onmessage = (message) => {
      const parsed = parseServerMessage(message.data)
      if (parsed && !this.disposed && this.channel === channel) this.events.onMessage(parsed)
    }
    channel.onclose = () => {
      if (!this.disposed && this.channel === channel) this.setStatus('lost')
    }
    pc.onconnectionstatechange = () => {
      if (this.disposed || this.pc !== pc) return
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.setStatus('lost')
      } else if (pc.connectionState === 'disconnected') {
        setTimeout(() => {
          if (!this.disposed && this.pc === pc && pc.connectionState !== 'connected') {
            this.setStatus('lost')
          }
        }, DISCONNECT_GRACE_MS)
      }
    }

    try {
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      await waitForIceComplete(pc)
      await apiSendSignal(this.roomCode, this.signalToken, {
        from: this.selfId,
        to: HOST_ID,
        kind: 'offer',
        sdp: pc.localDescription!.sdp,
      })

      let answered = false
      for (let i = 0; i < ANSWER_POLL_MAX_TRIES && !this.disposed; i++) {
        await new Promise((resolve) => setTimeout(resolve, ANSWER_POLL_INTERVAL_MS))
        try {
          const signals = await apiPollSignals(this.roomCode, this.selfId, this.signalToken)
          const answer = signals.find((signal) => signal.kind === 'answer' && signal.from === HOST_ID)
          if (answer) {
            await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
            answered = true
            break
          }
        } catch (error) {
          if (error instanceof SignalingError && error.code === 'ROOM_CLOSED') {
            throw new ConnectError('ROOM_CLOSED')
          }
        }
      }
      if (!answered) throw new ConnectError('TIMEOUT')

      await new Promise<void>((resolve, reject) => {
        if (channel.readyState === 'open') return resolve()
        const timer = setTimeout(() => reject(new ConnectError('FAILED')), 15_000)
        channel.onopen = () => {
          clearTimeout(timer)
          resolve()
        }
      })

      this.send({ t: 'JOIN', nickname: this.nickname })
      this.setStatus('connected')
    } catch (error) {
      if (!this.disposed && this.pc === pc) this.cleanupPeer()
      throw error
    }
  }

  async reconnect(): Promise<void> {
    if (this.disposed) return
    await this.connect()
  }

  private send(message: ClientMessage) {
    if (this.channel?.readyState === 'open') this.channel.send(encode(message))
  }

  sendIntent(intent: Record<string, unknown>) {
    this.send({ t: 'INTENT', intent })
  }

  sendReady(ready: boolean) {
    this.send({ t: 'READY', ready })
  }

  sendChat(text: string) {
    this.send({ t: 'CHAT', text })
  }

  private cleanupPeer() {
    const channel = this.channel
    const pc = this.pc
    this.channel = null
    this.pc = null
    channel?.close()
    pc?.close()
  }

  close() {
    this.disposed = true
    this.cleanupPeer()
    this.status = 'closed'
  }
}
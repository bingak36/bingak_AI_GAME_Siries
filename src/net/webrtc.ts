// RTCPeerConnection 보조 유틸.

export function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ]
  const turnUrl = import.meta.env.VITE_TURN_URL as string | undefined
  if (turnUrl) {
    servers.push({
      urls: turnUrl,
      username: (import.meta.env.VITE_TURN_USERNAME as string) ?? '',
      credential: (import.meta.env.VITE_TURN_CREDENTIAL as string) ?? '',
    })
  }
  return servers
}

export function createPeerConnection(): RTCPeerConnection {
  return new RTCPeerConnection({ iceServers: getIceServers() })
}

/** ICE 후보 수집이 끝날 때까지 대기 (상한 초과 시 지금까지 모인 후보로 진행) */
export function waitForIceComplete(
  pc: RTCPeerConnection,
  timeoutMs = 4000,
): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(finish, timeoutMs)
    function finish() {
      clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    function check() {
      if (pc.iceGatheringState === 'complete') finish()
    }
    pc.addEventListener('icegatheringstatechange', check)
  })
}

function randomUrlToken(bytesLength: number): string {
  const bytes = new Uint8Array(bytesLength)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function randomPeerId(prefix: string): string {
  return `${prefix}-${randomUrlToken(12)}`
}

/** 시그널링 큐를 읽고 쓰는 피어별 비밀값. */
export function randomSignalToken(): string {
  return randomUrlToken(32)
}
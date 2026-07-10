import { useEffect, useRef, useState } from 'react'
import { MAX_CHAT_LENGTH } from '../net/protocol'
import { useRoomStore } from '../store/room-store'
import { sendChat } from '../store/session-controller'

export function Chat() {
  const chat = useRoomStore((s) => s.chat)
  const selfId = useRoomStore((s) => s.selfId)
  const [text, setText] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [chat])

  function handleSend() {
    const clean = text.trim()
    if (!clean) return
    sendChat(clean)
    setText('')
  }

  return (
    <div className="chat panel">
      <div className="chat-title">대화</div>
      <div className="chat-list" ref={listRef}>
        {chat.length === 0 && (
          <div className="chat-empty">첫 메시지를 남겨보세요.</div>
        )}
        {chat.map((entry, i) =>
          entry.from === 'system' ? (
            <div key={i} className="chat-system">
              {entry.text}
            </div>
          ) : (
            <div
              key={i}
              className={`chat-msg ${entry.from === selfId ? 'mine' : ''}`}
            >
              <span className="chat-nick">{entry.nickname}</span>
              <span className="chat-text">{entry.text}</span>
            </div>
          ),
        )}
      </div>
      <div className="chat-input">
        <input
          value={text}
          maxLength={MAX_CHAT_LENGTH}
          placeholder="메시지 입력…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleSend()
          }}
        />
        <button className="btn btn-sm" onClick={handleSend} disabled={!text.trim()}>
          전송
        </button>
      </div>
    </div>
  )
}

import { useRoomStore } from '../store/room-store'

export function Toast() {
  const toast = useRoomStore((s) => s.toast)
  if (!toast) return null
  return <div className="toast">{toast.text}</div>
}

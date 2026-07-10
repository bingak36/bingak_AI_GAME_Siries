import type { GameType } from '../net/protocol'
import type { GameEngine } from './types'
import { chessEngine } from '../engine/chess/engine'
import { pokerEngine } from '../engine/poker/engine'

export const GAME_META: Record<GameType, { name: string; icon: string; desc: string }> = {
  chess: { name: '체스', icon: '♞', desc: '2인 · 클래식 체스' },
  poker: { name: '텍사스 홀덤', icon: '♠', desc: '2~8인 · 노리밋 홀덤' },
}

export function getEngine(type: GameType): GameEngine {
  switch (type) {
    case 'chess':
      return chessEngine as GameEngine
    case 'poker':
      return pokerEngine as GameEngine
  }
}

import { Hand } from 'pokersolver'

export interface EvalEntry {
  playerId: string
  cards7: string[]
}

export interface EvalResult {
  winners: string[]
  /** playerId → 족보 이름 (예: 'Two Pair') */
  names: Map<string, string>
}

export function evaluateWinners(entries: EvalEntry[]): EvalResult {
  const solved = entries.map((e) => ({ e, hand: Hand.solve(e.cards7) }))
  const winningHands = Hand.winners(solved.map((s) => s.hand))
  const winners = solved
    .filter((s) => winningHands.includes(s.hand))
    .map((s) => s.e.playerId)
  const names = new Map(solved.map((s) => [s.e.playerId, s.hand.descr || s.hand.name]))
  return { winners, names }
}

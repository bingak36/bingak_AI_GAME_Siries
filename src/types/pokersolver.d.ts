declare module 'pokersolver' {
  export interface SolvedHand {
    name: string
    descr: string
    rank: number
  }
  export const Hand: {
    solve(cards: string[]): SolvedHand
    winners(hands: SolvedHand[]): SolvedHand[]
  }
}

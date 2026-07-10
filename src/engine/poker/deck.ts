// 카드 표기: pokersolver 형식 — 랭크(2..9,T,J,Q,K,A) + 무늬(s,h,d,c). 예: 'As', 'Td'

export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'] as const
export const SUITS = ['s', 'h', 'd', 'c'] as const

export function newDeck(): string[] {
  const deck: string[] = []
  for (const r of RANKS) for (const s of SUITS) deck.push(r + s)
  // Fisher-Yates (crypto 난수)
  const rand = new Uint32Array(deck.length)
  crypto.getRandomValues(rand)
  for (let i = deck.length - 1; i > 0; i--) {
    const j = rand[i] % (i + 1)
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

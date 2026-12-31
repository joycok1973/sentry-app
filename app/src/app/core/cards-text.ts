/** A two-column report (balance sheet, income and expenditure) as a chat message, laid out as its screen is. */
export interface CardLine { label: string; value?: string; kind?: 'group' | 'total'; }
export interface Card { heading?: string; lines: CardLine[]; }

export function cardsText(title: string, subtitle: string, cards: Card[]): string {
  const text = (l: CardLine) => l.kind === 'group' ? `_${l.label}_` : l.kind === 'total' ? `*${l.label}: ${l.value}*` : `${l.label}: ${l.value}`;
  return [`*${title}*`, subtitle, ...cards.flatMap(c => ['', ...(c.heading ? [`*${c.heading.toUpperCase()}*`] : []), ...c.lines.map(text)])].join('\n');
}

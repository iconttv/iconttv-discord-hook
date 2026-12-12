// Stored names are display text, never resource URLs, identifiers, or markup.
export function cleanRecapLabel(value: string): string {
  let cleaned = value
    .replace(/https?:\/\/\S+|www\.\S+|data:\S+/giu, '')
    .replace(/<[@#][!&]?\d+>|\b\d{16,22}\b/gu, '')
    .replace(/[\p{Cc}\p{Cf}]/gu, character => character === '\u200d' ? character : character === '\n' || character === '\t' ? ' ' : '');
  // Repeat because deleting an embedded mark can join another mark's halves.
  let previous: string;
  do {
    previous = cleaned;
    cleaned = cleaned.replace(/iconttv/giu, '');
  } while (cleaned !== previous);
  return cleaned.replace(/\s+/gu, ' ').trim();
}

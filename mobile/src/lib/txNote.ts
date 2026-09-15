// WORKAROUND for backend gap: TransactionCreate (db.py) has no quantity or
// unit_price columns, only business_id/type/amount/category/date/note. We
// encode qty+unit price into a small parseable prefix on `note` so the app
// can read its own data back for display/editing. This is lossy/fragile by
// nature (a user editing `note` directly elsewhere could break the parse) —
// flagged in the plan as needing real `quantity`/`unit_price` columns.
const PREFIX_RE = /^\[qty:(-?[\d.]+);unit:(-?[\d.]+)\]\s?/;

export function encodeNote(quantity: number, unitPrice: number, userNote?: string): string {
  const prefix = `[qty:${quantity};unit:${unitPrice}]`;
  return userNote ? `${prefix} ${userNote}` : prefix;
}

export interface DecodedNote {
  quantity: number | null;
  unitPrice: number | null;
  userNote: string;
}

export function decodeNote(note: string | null): DecodedNote {
  if (!note) return { quantity: null, unitPrice: null, userNote: '' };
  const match = note.match(PREFIX_RE);
  if (!match) return { quantity: null, unitPrice: null, userNote: note };
  return {
    quantity: Number(match[1]),
    unitPrice: Number(match[2]),
    userNote: note.slice(match[0].length),
  };
}

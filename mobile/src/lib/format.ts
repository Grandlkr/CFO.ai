export function formatCurrency(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

// Collapses a figure once it's more than 6 digits (i.e. 1,000,000+) to
// "1.2M"/"3.4B" so a big balance never wraps or shrinks the hero balance
// card's font. Below that threshold, shows the full amount -- 6 digits or
// fewer (up to 999,999) is exactly the range still comfortably readable at
// the balance card's large display type. One decimal place, trimmed when
// it's a whole number (e.g. "2M" not "2.0M"). Used only for the Dashboard
// balance display; every other amount in the app (transaction rows,
// reports, invoices) still uses formatCurrency's full precision.
export function formatCurrencyCollapsed(amount: number, currency: string): string {
  const abs = Math.abs(amount);
  if (abs < 1_000_000) return formatCurrency(amount, currency);

  const [suffix, divisor] = abs >= 1_000_000_000 ? ['B', 1_000_000_000] : ['M', 1_000_000];
  const scaled = abs / divisor;
  const rounded = Math.round(scaled * 10) / 10;
  const numberPart = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);

  // Reuse formatCurrency just to get the right currency symbol/sign
  // placement for this locale, then splice the collapsed number in. A
  // multi-letter code (GHS, ZAR -- currencies with no dedicated symbol in
  // this locale) reads better with a space than a single glyph (₦) does.
  const symbolProbe = formatCurrency(0, currency).replace(/[\d.,]/g, '').trim();
  const glued = symbolProbe.length > 1 ? `${symbolProbe} ${numberPart}${suffix}` : `${symbolProbe}${numberPart}${suffix}`;
  return amount < 0 ? `-${glued}` : glued;
}

// Live thousands-grouping for numeric TextFields (see TextField.tsx) --
// mirrors static/owo-app.js's formatGroupedNumber exactly, same reasoning:
// a plain numeric keyboard field showing "1234567" is hard to scan at a
// glance; "1,234,567" reads instantly. Digits and at most one decimal point
// only -- anything else typed/pasted is dropped rather than rejected
// outright, since a numeric-keyboard field has nothing else valid to type.
export function formatGroupedNumber(raw: string): string {
  const negative = raw.trim().charAt(0) === '-';
  let cleaned = raw.replace(/[^\d.]/g, '');
  const dot = cleaned.indexOf('.');
  if (dot !== -1) {
    cleaned = cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, '');
  }
  const [intPart, decimalPart] = cleaned.split('.');
  const trimmedInt = intPart.replace(/^0+(?=\d)/, '');
  const grouped = trimmedInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const out = decimalPart !== undefined ? `${grouped}.${decimalPart}` : grouped;
  return negative && cleaned ? `-${out}` : out;
}

// The inverse -- what a TextField actually reports back via onChangeText
// (and what every screen's own state/Number(...) conversions already
// expect): digits and at most one decimal point, no grouping commas.
export function cleanNumberString(raw: string): string {
  const negative = raw.trim().charAt(0) === '-';
  let cleaned = raw.replace(/[^\d.]/g, '');
  const dot = cleaned.indexOf('.');
  if (dot !== -1) {
    cleaned = cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, '');
  }
  return negative && cleaned ? `-${cleaned}` : cleaned;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDateGroup(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, today)) return 'Today';
  if (sameDay(d, yesterday)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
}

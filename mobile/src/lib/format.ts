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

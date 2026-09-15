import type { InventoryItem } from '../types';

// Frontend-only heuristic: the backend inventory model has no reorder-level
// field, so "low stock" is just a fixed local threshold.
export const LOW_STOCK_THRESHOLD = 5;

export function isLowStock(item: InventoryItem): boolean {
  return item.quantity <= LOW_STOCK_THRESHOLD;
}

export function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array(n + 1);
  const curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

export function findExactMatch(items: InventoryItem[], name: string): InventoryItem | null {
  const target = normalizeName(name);
  return items.find((item) => normalizeName(item.name) === target) ?? null;
}

// Returns the closest existing item if it's a "probably the same thing, did
// you mistype it" match — close in edit distance but not identical, and not
// so far apart that it's just a different item.
export function findNearDuplicate(items: InventoryItem[], name: string): InventoryItem | null {
  const target = normalizeName(name);
  if (!target) return null;
  let best: InventoryItem | null = null;
  let bestDistance = Infinity;
  for (const item of items) {
    const candidate = normalizeName(item.name);
    if (candidate === target) continue; // exact matches aren't "near" duplicates
    const distance = levenshtein(target, candidate);
    const maxLen = Math.max(target.length, candidate.length);
    const similarity = 1 - distance / maxLen;
    if (similarity >= 0.75 && distance < bestDistance) {
      best = item;
      bestDistance = distance;
    }
  }
  return best;
}

// General-purpose fuzzy "does this text match this search query" check --
// used for search boxes (transactions, etc.), not just inventory near-dup
// detection. Exact substring is the fast path; falls back to comparing the
// query against each word in the text so small typos ("trasnport") still
// surface results, without matching on completely unrelated short words.
export function fuzzyIncludes(text: string, query: string): boolean {
  const t = normalizeName(text);
  const q = normalizeName(query);
  if (!q) return true;
  if (t.includes(q)) return true;
  if (q.length < 3) return false; // too short for edit-distance to mean anything
  return t.split(' ').some((word) => {
    const maxLen = Math.max(q.length, word.length);
    if (maxLen === 0) return false;
    const similarity = 1 - levenshtein(q, word) / maxLen;
    return similarity >= 0.7;
  });
}

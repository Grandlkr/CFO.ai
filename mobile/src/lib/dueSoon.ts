import type { Debt, DebtDirection, RecurringSchedule } from '../types';

// Same "only surface what needs attention" reasoning as inventoryMatch.ts's
// LOW_STOCK_THRESHOLD -- due within this many days, OR already overdue
// (never a lower bound; an item overdue by a month still shows, same as Low
// Stock showing Out of Stock rather than hiding it once "too" low). A debt
// with no due_date, or already settled, never appears here -- only in the
// full Credit Book list. Mirrors static/owo-app.js's buildDueSoonItems
// exactly -- keep both in sync if this logic changes.
export const DUE_SOON_THRESHOLD_DAYS = 5;

export interface DueSoonItem {
  kind: 'schedule' | 'debt';
  key: string;
  label: string;
  amount: number;
  dueDate: string; // ISO yyyy-mm-dd
  isOverdue: boolean;
  scheduleId?: string;
  debtId?: string;
  direction?: DebtDirection;
}

// 'YYYY-MM-DD' parsed as LOCAL midnight, not UTC -- `new Date(str)` on a
// bare date string parses as UTC midnight, which can land on the wrong
// calendar day once rendered in a negative-UTC-offset timezone.
function parseLocalDate(isoDateStr: string): Date {
  const [y, m, d] = isoDateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function buildDueSoonItems(debts: Debt[], schedules: RecurringSchedule[]): DueSoonItem[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() + DUE_SOON_THRESHOLD_DAYS);

  const items: DueSoonItem[] = [];

  for (const s of schedules) {
    if (!s.active) continue;
    const due = parseLocalDate(s.next_due_date);
    if (due > cutoff) continue;
    items.push({
      kind: 'schedule',
      key: `schedule:${s.id}`,
      label: s.category,
      amount: s.amount_per_period,
      dueDate: s.next_due_date,
      isOverdue: due < today,
      scheduleId: s.id,
    });
  }

  for (const d of debts) {
    if (!d.due_date || d.status === 'settled') continue;
    const due = parseLocalDate(d.due_date);
    if (due > cutoff) continue;
    items.push({
      kind: 'debt',
      key: `debt:${d.id}`,
      label: d.direction === 'receivable' ? `${d.counterparty_name || 'Someone'} owes you` : `You owe ${d.counterparty_name || 'someone'}`,
      amount: d.outstanding,
      dueDate: d.due_date,
      isOverdue: due < today,
      debtId: d.id,
      direction: d.direction,
    });
  }

  items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return items;
}

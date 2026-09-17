import { formatCurrency } from './format';
import { isLowStock } from './inventoryMatch';
import type { InventoryItem, Transaction } from '../types';

// A deterministic, no-AI insight -- used only when the real agent-backed
// insight (chatApi.streamInsight) fails or comes back empty, so the
// Dashboard's Insight card is never left showing a bare error. Less sharp
// than what the agent would say, but always available and always grounded
// in real numbers, never fabricated.
export function buildFallbackInsight(transactions: Transaction[], inventory: InventoryItem[], currency: string): string {
  const income = transactions.filter((t) => t.type === 'sale').reduce((s, t) => s + t.amount, 0);
  const expense = transactions.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  const net = income - expense;
  const lowStock = inventory.filter(isLowStock);

  const moneyLine =
    transactions.length === 0
      ? 'No sales or expenses logged yet.'
      : `You've brought in ${formatCurrency(income, currency)} and spent ${formatCurrency(expense, currency)} so far, netting ${formatCurrency(net, currency)}.`;
  const stockLine =
    lowStock.length === 0 ? '' : ` ${lowStock.length} item${lowStock.length === 1 ? '' : 's'} ${lowStock.length === 1 ? 'is' : 'are'} running low on stock.`;

  return moneyLine + stockLine;
}

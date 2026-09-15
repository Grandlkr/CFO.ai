import { isLowStock } from './inventoryMatch';
import type { InventoryItem, Transaction } from '../types';

// WORKAROUND: POST /chat (ai.py) takes only {notes: string} — no business_id,
// no server-side data access, despite prompt.txt promising the AI can see
// transactions/inventory. We build that context client-side and prepend it
// to the free-text `notes` field, reusing the endpoint as-is. True grounding
// (and not shipping a chunk of financial data through a "notes" field every
// message) belongs server-side — flagged in the plan.
export function buildChatPrompt(
  userMessage: string,
  transactions: Transaction[],
  inventory: InventoryItem[],
  businessName: string,
  currency: string
): string {
  if (transactions.length === 0 && inventory.length === 0) {
    return (
      `Business: ${businessName} (currency: ${currency}). No transactions or inventory have been logged yet.\n\n` +
      `User question: ${userMessage}`
    );
  }

  const recent = [...transactions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 20)
    .map((t) => `- ${t.date} | ${t.type} | ${t.category} | ${t.amount}`)
    .join('\n');

  const totalIncome = transactions.filter((t) => t.type === 'sale').reduce((s, t) => s + t.amount, 0);
  const totalExpense = transactions.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);

  const lowStock = inventory.filter(isLowStock).map((i) => `- ${i.name}: ${i.quantity} left`).join('\n');

  const contextParts = [
    `Business: ${businessName} (currency: ${currency}).`,
    `Lifetime totals — income: ${totalIncome}, expenses: ${totalExpense}, net: ${totalIncome - totalExpense}.`,
    recent ? `Recent transactions (most recent first, up to 20):\n${recent}` : null,
    lowStock ? `Low stock items:\n${lowStock}` : null,
  ].filter(Boolean);

  return `${contextParts.join('\n\n')}\n\nUser question: ${userMessage}`;
}

// Powers the Dashboard's Insights card — same context-injection workaround
// as buildChatPrompt, but asks for one proactive observation instead of
// answering a question, mirroring prompt.txt's "be proactive" instruction.
export function buildInsightPrompt(
  transactions: Transaction[],
  inventory: InventoryItem[],
  businessName: string,
  currency: string
): string {
  const base = buildChatPrompt(
    "Give me ONE proactive insight or piece of advice, like a manager scanning the numbers " +
      'and flagging what matters most right now — a risk, a win, a pattern worth noting. ' +
      '2-3 short sentences, no headers, no bullet points, no preamble like "Here is an insight". ' +
      'Ground it only in the data above — never invent figures.',
    transactions,
    inventory,
    businessName,
    currency
  );
  return base;
}

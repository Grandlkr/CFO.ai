import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { formatCurrency } from './format';

export interface InvoiceLine {
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface InvoiceDocument {
  businessName: string;
  recipient: string;
  dueDate?: string | null;
  note?: string | null;
  currency: string;
  lines: InvoiceLine[];
  total: number;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

// Shared HTML template for the printable/shareable invoice PDF -- used by
// both the manual "New Invoice" flow (invoices/new.tsx) and a chat-generated
// invoice (InvoiceCard, from the agent's generate_invoice tool), so the two
// never drift.
export function buildInvoiceHtml(doc: InvoiceDocument): string {
  const rows = doc.lines
    .map(
      (l) => `<tr>
        <td>${escapeHtml(l.description)}</td>
        <td style="text-align:center">${l.quantity}</td>
        <td style="text-align:right">${formatCurrency(l.unitPrice, doc.currency)}</td>
        <td style="text-align:right">${formatCurrency(l.amount, doc.currency)}</td>
      </tr>`
    )
    .join('');

  return `
    <html>
      <head><meta charset="utf-8" /><style>
        body { font-family: -apple-system, Helvetica, Arial, sans-serif; color: #1b1b1d; padding: 32px; }
        h1 { color: #091426; font-size: 22px; margin-bottom: 4px; }
        .meta { color: #45474c; font-size: 13px; margin-bottom: 24px; }
        table { width: 100%; border-collapse: collapse; margin-top: 16px; }
        th { text-align: left; font-size: 12px; text-transform: uppercase; color: #75777d; border-bottom: 2px solid #091426; padding-bottom: 6px; }
        td { padding: 8px 0; border-bottom: 1px solid #eee; font-size: 13px; }
        .total { text-align: right; margin-top: 16px; font-size: 18px; color: #091426; font-weight: 600; }
        .note { margin-top: 24px; font-size: 12px; color: #45474c; }
      </style></head>
      <body>
        <h1>Invoice</h1>
        <div class="meta">
          From: ${escapeHtml(doc.businessName)}<br/>
          To: ${escapeHtml(doc.recipient)}<br/>
          ${doc.dueDate ? `Due: ${escapeHtml(doc.dueDate)}<br/>` : ''}
        </div>
        <table>
          <thead><tr><th>Description</th><th>Qty</th><th>Unit Price</th><th>Amount</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="total">Total: ${formatCurrency(doc.total, doc.currency)}</div>
        ${doc.note ? `<div class="note">${escapeHtml(doc.note)}</div>` : ''}
      </body>
    </html>
  `;
}

// Generates the PDF and hands it off through the platform's share/print flow
// -- same behavior invoices/new.tsx always had inline, now reusable from the
// chat-generated InvoiceCard too. Nothing is persisted, same as before.
export async function shareInvoicePdf(doc: InvoiceDocument): Promise<void> {
  const html = buildInvoiceHtml(doc);
  if (Platform.OS === 'web') {
    // expo-print's web implementation opens the browser's print dialog
    // directly and returns no file uri, unlike native -- nothing to share.
    await Print.printToFileAsync({ html });
    return;
  }
  const { uri } = await Print.printToFileAsync({ html });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `Invoice for ${doc.recipient}` });
  }
}

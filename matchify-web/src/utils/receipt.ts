/** A printable receipt for one wallet transaction, opened in a new window for the browser's Print / Save as PDF. */
import type { WalletTransaction } from '@/services/walletService';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const pkr = (n: number) => `PKR ${Math.abs(n).toLocaleString('en-PK')}`;

export function receiptHtml(t: WalletTransaction, typeLabel: string, simulated: boolean): string {
  const when = new Date(t.createdAt).toLocaleString('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' });
  const rows: [string, string][] = [
    ['Transaction', `#${t.id}`],
    ['Date', `${when} (Pakistan time)`],
    ['Type', typeLabel],
    ['Amount', `${t.amount > 0 ? '+' : '−'}${pkr(t.amount)}`],
    ['Balance after', pkr(t.balanceAfter)],
    ...(t.bookingReference ? ([['Booking', t.bookingReference]] as [string, string][]) : []),
    ...(t.description ? ([['Details', t.description]] as [string, string][]) : []),
  ];
  return `<!doctype html><html><head><meta charset="utf-8"><title>Matchify receipt #${esc(t.id)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:420px;margin:32px auto;color:#111}h1{font-size:20px}td{padding:6px 0;vertical-align:top}td:first-child{color:#666;padding-right:16px}.note{margin-top:20px;font-size:12px;color:#666}</style>
</head><body><h1>Matchify wallet receipt</h1><table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>
${simulated ? '<p class="note">Simulated payment for the Matchify demo: no real money was moved.</p>' : ''}</body></html>`;
}

export function printReceipt(t: WalletTransaction, typeLabel: string, simulated: boolean): void {
  const w = window.open('', '_blank', 'noopener,width=520,height=640');
  if (!w) return;
  w.document.write(receiptHtml(t, typeLabel, simulated));
  w.document.close();
  w.focus();
  w.print();
}

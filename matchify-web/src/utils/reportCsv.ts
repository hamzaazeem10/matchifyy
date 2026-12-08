import type { Report } from '@/types';

/** The same CSV the server writes: plain numbers, quoted text, and formula-looking cells defused. */
function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(Math.round(v * 100) / 100) : v;
  const plainNumber = /^-?\d+(\.\d+)?$/.test(s) || /^\+\d[\d -]{6,}$/.test(s);
  const safe = /^[=+\-@\t\r]/.test(s) && !plainNumber ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function reportToCsv(report: Report): string {
  const lines: string[] = [];
  const multi = report.sections.length > 1;
  report.sections.forEach((section, i) => {
    if (multi) {
      if (i > 0) lines.push('');
      lines.push(cell(section.title));
    }
    lines.push(section.columns.map((c) => cell(c.kind === 'money' ? `${c.label} (PKR)` : c.label)).join(','));
    section.rows.forEach((row) => lines.push(section.columns.map((c) => cell(row[c.key])).join(',')));
  });
  return `﻿${lines.join('\r\n')}\r\n`;
}

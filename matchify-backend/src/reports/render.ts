import PDFDocument from 'pdfkit';
import type { Response } from 'express';

/** A report: a few headline figures, then one or more tables. Rendered as JSON, CSV or PDF. */
export interface Column {
  key: string;
  label: string;
  align?: 'left' | 'right';
  /** Relative width in the PDF (default 1). */
  width?: number;
  kind?: 'money' | 'number' | 'percent' | 'text';
  /** Left out of the PDF (too wide for the page); always in the CSV. */
  csvOnly?: boolean;
}
export interface Section {
  title: string;
  columns: Column[];
  rows: Record<string, string | number | null>[];
  /** Shown under the table when rows were left out of the PDF. */
  note?: string;
}
export interface Report {
  title: string;
  subtitle: string;
  generatedAt: string;
  summary: { label: string; value: string }[];
  sections: Section[];
}

export const PDF_ROW_LIMIT = 2000;

const money = (n: number) => `PKR ${Math.round(n).toLocaleString('en-US')}`;
function cell(col: Column, v: string | number | null | undefined, forCsv: boolean): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') {
    if (forCsv) return String(Math.round(v * 100) / 100); // plain numbers, so spreadsheets can add them up
    if (col.kind === 'money') return money(v);
    if (col.kind === 'percent') return `${v}%`;
    return v.toLocaleString('en-US');
  }
  return String(v);
}

// ------------------------------------------------------------------ CSV
/** RFC 4180 quoting; cells starting with = + - @ are prefixed so spreadsheets don't run them as formulas. */
function csvCell(s: string): string {
  const plainNumber = /^-?\d+(\.\d+)?$/.test(s) || /^\+\d[\d -]{6,}$/.test(s); // amounts, phone numbers
  const safe = /^[=+\-@\t\r]/.test(s) && !plainNumber ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(report: Report): string {
  const lines: string[] = [];
  const multi = report.sections.length > 1;
  report.sections.forEach((section, i) => {
    if (multi) {
      if (i > 0) lines.push('');
      lines.push(csvCell(section.title));
    }
    lines.push(section.columns.map((c) => csvCell(c.kind === 'money' ? `${c.label} (PKR)` : c.label)).join(','));
    section.rows.forEach((row) => lines.push(section.columns.map((c) => csvCell(cell(c, row[c.key], true))).join(',')));
  });
  // A byte-order mark so Excel opens UTF-8 names correctly.
  return `﻿${lines.join('\r\n')}\r\n`;
}

// ------------------------------------------------------------------ PDF
const INK = '#111827';
const MUTED = '#6b7280';
const LINE = '#e5e7eb';
const BRAND = '#16a34a';

/** WinAnsi fonts can't draw every character; swap the common ones and drop the rest. */
const pdfText = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E -ÿ–—•]/g, '');

/** Shortens text with "..." so it fits on one line of the given width at the current font. */
function fit(doc: PDFKit.PDFDocument, text: string, width: number): string {
  if (doc.widthOfString(text) <= width) return text;
  let t = text;
  while (t.length > 1 && doc.widthOfString(`${t}...`) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}

export function writePdf(report: Report, res: Response, filename: string): void {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 40, bottom: 48, left: 40, right: 40 }, bufferPages: true, info: { Title: report.title, Author: 'Matchify' } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;

  // Header
  doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(10).text('MATCHIFY', left, 40);
  doc.fillColor(INK).fontSize(18).text(pdfText(report.title), left, 56);
  doc.fillColor(MUTED).font('Helvetica').fontSize(10).text(pdfText(report.subtitle), left, doc.y + 2);
  doc.text(`Generated ${report.generatedAt}`, left, doc.y + 1);
  doc.moveDown(0.8);

  // Summary figures, four to a row
  if (report.summary.length) {
    const per = 4;
    const boxW = (width - (per - 1) * 10) / per;
    report.summary.forEach((s, i) => {
      if (i % per === 0 && i > 0) doc.y += 52;
      const x = left + (i % per) * (boxW + 10);
      const y = doc.y;
      doc.roundedRect(x, y, boxW, 44, 6).strokeColor(LINE).lineWidth(1).stroke();
      doc.fillColor(MUTED).font('Helvetica').fontSize(8.5);
      doc.text(fit(doc, pdfText(s.label).toUpperCase(), boxW - 20), x + 10, y + 8, { width: boxW - 20, lineBreak: false });
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(13);
      doc.text(fit(doc, pdfText(s.value), boxW - 20), x + 10, y + 22, { width: boxW - 20, lineBreak: false });
      doc.y = y;
    });
    doc.y += 62;
  }

  // Tables
  for (const full of report.sections) {
    const section = { ...full, columns: full.columns.filter((c) => !c.csvOnly) };
    const rows = section.rows.slice(0, PDF_ROW_LIMIT);
    const total = section.columns.reduce((t, c) => t + (c.width ?? 1), 0);
    const widths = section.columns.map((c) => ((c.width ?? 1) / total) * width);
    const rowH = 18;

    const header = () => {
      doc.rect(left, doc.y, width, rowH).fill('#f3f4f6');
      let x = left;
      const y = doc.y;
      section.columns.forEach((c, i) => {
        doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8);
        doc.text(fit(doc, pdfText(c.label), widths[i]! - 10), x + 5, y + 5, { width: widths[i]! - 10, align: c.align ?? 'left', lineBreak: false });
        x += widths[i]!;
      });
      doc.y = y + rowH;
    };

    if (doc.y + 60 > bottom()) doc.addPage();
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text(pdfText(section.title), left, doc.y);
    doc.moveDown(0.4);
    header();
    if (rows.length === 0) {
      doc.fillColor(MUTED).font('Helvetica').fontSize(9).text('Nothing in this period.', left + 5, doc.y + 5);
      doc.y += rowH;
    }
    rows.forEach((row) => {
      if (doc.y + rowH > bottom()) {
        doc.addPage();
        header();
      }
      const y = doc.y;
      let x = left;
      section.columns.forEach((c, i) => {
        doc.fillColor(INK).font('Helvetica').fontSize(8.5);
        doc.text(fit(doc, pdfText(cell(c, row[c.key], false)), widths[i]! - 10), x + 5, y + 5, { width: widths[i]! - 10, align: c.align ?? 'left', lineBreak: false });
        x += widths[i]!;
      });
      doc.moveTo(left, y + rowH).lineTo(left + width, y + rowH).strokeColor(LINE).lineWidth(0.5).stroke();
      doc.y = y + rowH;
    });
    const note = section.rows.length > PDF_ROW_LIMIT ? `Showing the first ${PDF_ROW_LIMIT} of ${section.rows.length} rows. Download the CSV for all of them.` : section.note;
    if (note) doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(pdfText(note), left, doc.y + 4);
    doc.y += 18;
  }

  // Page numbers
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc.page.margins.bottom = 0; // writing in the footer area must not start a new page
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - 30, { width, align: 'right', lineBreak: false });
  }
  doc.end();
}

export function sendReport(res: Response, report: Report, format: 'json' | 'csv' | 'pdf', baseName: string): void {
  if (format === 'json') {
    res.json(report);
    return;
  }
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.csv"`);
    res.send(toCsv(report));
    return;
  }
  writePdf(report, res, `${baseName}.pdf`);
}

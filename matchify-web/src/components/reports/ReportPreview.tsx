import { Card } from '@/components/ui/Card';
import { formatPKR } from '@/utils/formatters';
import type { Report, ReportColumn } from '@/types';

function show(col: ReportColumn, v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'number') {
    if (col.kind === 'money') return formatPKR(v);
    if (col.kind === 'percent') return `${v}%`;
    return v.toLocaleString('en-US');
  }
  return v;
}

/** The report as it will appear in the files: headline figures, then each table. */
export function ReportPreview({ report }: { report: Report }) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg text-text">{report.title}</h2>
        <p className="text-sm text-text-muted">{report.subtitle}</p>
      </div>
      {report.summary.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {report.summary.map((s) => (
            <div key={s.label} className="rounded-xl border border-border bg-surface px-4 py-3">
              <dt className="text-xs uppercase tracking-wide text-text-faint">{s.label}</dt>
              <dd className="mt-1 text-lg tabular-nums text-text">{s.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {report.sections.map((section) => (
        <Card key={section.title} padding="sm">
          <h3 className="mb-3 text-[15px] text-text">{section.title}</h3>
          {section.rows.length === 0 ? (
            <p className="text-sm text-text-muted">Nothing in this period.</p>
          ) : (
            <div tabIndex={0} className="max-h-[28rem] overflow-auto">
              <table className="w-full min-w-[640px] border-collapse text-sm">
                <caption className="sr-only">{section.title}</caption>
                <thead className="sticky top-0 bg-surface">
                  <tr className="border-b border-border">
                    {section.columns.map((c) => (
                      <th key={c.key} scope="col" className={['whitespace-nowrap px-2 pb-2 text-xs font-medium uppercase tracking-wide text-text-faint', c.align === 'right' ? 'text-right' : 'text-left'].join(' ')}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {section.rows.map((row, i) => (
                    <tr key={i} className="border-b border-border last:border-b-0">
                      {section.columns.map((c) => (
                        <td key={c.key} className={['whitespace-nowrap px-2 py-2 text-text', c.align === 'right' ? 'text-right tabular-nums' : ''].join(' ')}>
                          {show(c, row[c.key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {section.note && <p className="mt-2 text-xs text-text-faint">{section.note}</p>}
        </Card>
      ))}
    </div>
  );
}

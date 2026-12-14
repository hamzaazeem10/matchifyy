import type { ReactNode } from 'react';

export interface TableColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

interface TableProps<T> {
  columns: TableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
}

const alignClasses: Record<NonNullable<TableColumn<unknown>['align']>, string> = {
  left: 'text-left',
  right: 'text-right',
  center: 'text-center',
};

export function Table<T>({ columns, rows, getRowKey }: TableProps<T>) {
  return (
    <div tabIndex={0} className="relative overflow-x-auto -mx-5 lg:-mx-6 px-5 lg:px-6">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-border-strong">
            {columns.map((col) => (
              <th
                key={col.key}
                className={[
                  'pb-3 font-display text-[12px] font-semibold uppercase tracking-[0.12em] text-text-faint',
                  alignClasses[col.align ?? 'left'],
                  col.className ?? '',
                ].join(' ')}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={getRowKey(row)}
              className="border-b border-border transition-colors last:border-b-0 hover:bg-surface-raised"
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={[
                    'py-3.5 text-text',
                    alignClasses[col.align ?? 'left'],
                    col.className ?? '',
                  ].join(' ')}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

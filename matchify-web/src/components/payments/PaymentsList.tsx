import { Card } from '@/components/ui/Card';
import { Table } from '@/components/ui/Table';
import type { TableColumn } from '@/components/ui/Table';
import { Button } from '@/components/ui/Button';
import { PaymentStatusBadge } from '@/components/ui/PaymentStatusBadge';
import { formatPKR, formatRelativeTime } from '@/utils/formatters';
import { paymentMethodLabels, transactionLabel } from '@/utils/paymentLabels';
import type { PaymentWithDetails } from '@/types';

interface PaymentsListProps {
  payments: PaymentWithDetails[];
  onOpen: (payment: PaymentWithDetails) => void;
  busy?: boolean;
}

export function PaymentsList({ payments, onOpen, busy }: PaymentsListProps) {
  const columns: TableColumn<PaymentWithDetails>[] = [
    {
      key: 'txn',
      header: 'Transaction',
      render: (p) => (
        <button onClick={() => onOpen(p)} className="font-medium text-brand hover:underline" aria-label={`Open payment ${transactionLabel(p)} for ${p.bookingReference}`}>
          {transactionLabel(p)}
        </button>
      ),
    },
    { key: 'booking', header: 'Booking', render: (p) => p.bookingReference },
    {
      key: 'player',
      header: 'Player',
      render: (p) => (
        <div>
          <p className="text-sm text-text">{p.playerName}</p>
          <p className="text-xs text-text-faint">
            {p.courtName} · {p.facilityName}
          </p>
        </div>
      ),
    },
    { key: 'method', header: 'Method', render: (p) => paymentMethodLabels[p.method] },
    { key: 'date', header: 'Date', render: (p) => formatRelativeTime(p.createdAt) },
    { key: 'amount', header: 'Amount', align: 'right', render: (p) => <span className="tabular-nums">{formatPKR(p.amount)}</span> },
    { key: 'status', header: 'Status', render: (p) => <PaymentStatusBadge status={p.status} /> },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (p) => (
        <Button size="sm" variant="secondary" onClick={() => onOpen(p)}>
          View
        </Button>
      ),
    },
  ];

  return (
    <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
      <Card className="hidden md:block">
        <Table columns={columns} rows={payments} getRowKey={(p) => p.id} />
      </Card>

      <ul className="flex flex-col gap-3 md:hidden">
        {payments.map((p) => (
          <li key={p.id}>
            <button
              onClick={() => onOpen(p)}
              className="w-full rounded-2xl border border-border bg-surface p-4 text-left transition-colors hover:bg-surface-hover"
              aria-label={`Open payment ${transactionLabel(p)} for ${p.bookingReference}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-brand">{transactionLabel(p)}</p>
                  <p className="mt-0.5 text-sm text-text">{p.playerName}</p>
                </div>
                <span className="text-sm font-medium tabular-nums text-text">{formatPKR(p.amount)}</span>
              </div>
              <p className="mt-2 text-xs text-text-muted">
                {p.bookingReference} · {paymentMethodLabels[p.method]} · {formatRelativeTime(p.createdAt)}
              </p>
              <div className="mt-3">
                <PaymentStatusBadge status={p.status} />
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { AskAssistant } from '@/components/ai/AskAssistant';
import type { FormEvent } from 'react';
import { ArrowDownLeft, ArrowUpRight, Loader2, PiggyBank } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { WALLET_MAX_AMOUNT, WALLET_MIN_AMOUNT, walletService, walletTypeLabels } from '@/services/walletService';
import type { WalletTransaction } from '@/services/walletService';
import { formatPKR } from '@/utils/formatters';
import type { PaginatedResponse } from '@/types';
import { printReceipt } from '@/utils/receipt';

const PAGE_SIZE = 10;
const QUICK_AMOUNTS = [1000, 2500, 5000];

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k_${Math.random().toString(36).slice(2)}${Date.now()}`);

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function validate(raw: string, max: number): string | null {
  if (!raw.trim()) return 'Enter an amount.';
  const amount = Number(raw);
  if (!Number.isInteger(amount)) return 'Use whole rupees.';
  if (amount < WALLET_MIN_AMOUNT) return `The smallest amount is ${formatPKR(WALLET_MIN_AMOUNT)}.`;
  if (amount > max) return max < WALLET_MAX_AMOUNT ? `You can withdraw up to ${formatPKR(max)}.` : `The largest amount at once is ${formatPKR(WALLET_MAX_AMOUNT)}.`;
  return null;
}

/** Shown instead of the money forms when no payment provider is connected (WALLET_DEMO_MONEY off). */
function NoPayments() {
  return (
    <p className="text-sm text-text-muted">
      Adding and withdrawing money isn’t available yet. You can pay for bookings at the venue or by bank transfer, and refunds of wallet payments still arrive here.
    </p>
  );
}

/** One money form: top up (everyone) or withdraw (owners). Each submit has its own key, so a double-click moves money once. */
function MoneyForm({ kind, balance, onDone }: { kind: 'topup' | 'withdraw'; balance: number; onDone: (balance: number) => void }) {
  const { user } = useAuth();
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const [key, setKey] = useState(newKey);
  // Money leaving the wallet is checked once more before it goes.
  const [confirming, setConfirming] = useState(false);
  const max = kind === 'withdraw' ? Math.min(WALLET_MAX_AMOUNT, Math.floor(balance)) : WALLET_MAX_AMOUNT;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const problem = validate(amount, max);
    setError(problem);
    if (problem) return;
    if (kind === 'withdraw') setConfirming(true);
    else void send();
  }

  async function send() {
    if (!user || busy) return;
    setBusy(true);
    try {
      const result =
        kind === 'topup' ? await walletService.topUp(user.id, Number(amount), key) : await walletService.withdraw(user.id, Number(amount), key);
      onDone(result.balance);
      toast({
        title: kind === 'topup' ? 'Wallet topped up' : 'Withdrawal requested',
        description: `${formatPKR(Number(amount))} ${kind === 'topup' ? 'added' : 'sent to your bank account'}. New balance: ${formatPKR(result.balance)}.`,
        tone: 'success',
      });
      setAmount('');
      setKey(newKey());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t go through. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const label = kind === 'topup' ? 'Top-up amount (PKR)' : 'Withdrawal amount (PKR)';
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <Input
        label={label}
        inputMode="numeric"
        value={amount}
        onChange={(e) => {
          setAmount(e.target.value.replace(/\D/g, ''));
          setError(null);
        }}
        error={error ?? undefined}
        hint={`${formatPKR(WALLET_MIN_AMOUNT)} to ${formatPKR(max)}`}
      />
      {kind === 'topup' && (
        <div className="flex flex-wrap gap-2" aria-label="Quick amounts">
          {QUICK_AMOUNTS.map((a) => (
            <Button key={a} type="button" variant="secondary" size="sm" onClick={() => { setAmount(String(a)); setError(null); }}>
              {formatPKR(a)}
            </Button>
          ))}
        </div>
      )}
      <Button type="submit" disabled={busy || (kind === 'withdraw' && balance < WALLET_MIN_AMOUNT)}>
        {busy ? (
          <>
            <Loader2 size={16} className="animate-spin" /> {kind === 'topup' ? 'Adding…' : 'Sending…'}
          </>
        ) : kind === 'topup' ? (
          'Add money'
        ) : (
          'Withdraw'
        )}
      </Button>
      <p className="text-xs text-text-faint">
        {kind === 'topup' ? 'Simulated payment (demo top-up): no real money is charged and no card details are asked for.' : 'Simulated payout (demo): no real money is sent.'}
      </p>
      <ConfirmDialog
        open={confirming}
        title={`Withdraw ${formatPKR(Number(amount) || 0)}?`}
        description={`It goes to your bank account and can’t be stopped once sent. Your wallet will have ${formatPKR(balance - (Number(amount) || 0))} left.`}
        confirmLabel="Withdraw money"
        busyLabel="Sending…"
        cancelLabel="Not now"
        onClose={() => setConfirming(false)}
        onConfirm={send}
      />
    </form>
  );
}

const FILTER_LABELS: Record<string, string> = {
  topup: 'Top-ups',
  booking_payment: 'Booking payments',
  refund: 'Refunds',
  payout: 'Withdrawals',
  earning: 'Earnings',
  earning_reversal: 'Earnings returned',
  adjustment: 'Adjustments',
};

function TransactionRow({ t, simulated }: { t: WalletTransaction; simulated: boolean }) {
  const incoming = t.amount > 0;
  return (
    <li className="flex items-center justify-between gap-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className={['flex h-9 w-9 shrink-0 items-center justify-center rounded-full', incoming ? 'bg-brand-soft text-brand' : 'bg-surface-raised text-text-muted'].join(' ')}>
          {incoming ? <ArrowDownLeft size={16} aria-hidden="true" /> : <ArrowUpRight size={16} aria-hidden="true" />}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm text-text">{walletTypeLabels[t.type] ?? t.type}{t.bookingReference ? ` · ${t.bookingReference}` : ''}</p>
          <p className="text-xs text-text-muted">{formatWhen(t.createdAt)}</p>
        </div>
      </div>
      <div className="text-right">
        <p className={['text-sm font-semibold tabular-nums', incoming ? 'text-brand' : 'text-text'].join(' ')}>
          {incoming ? '+' : '−'}
          {formatPKR(Math.abs(t.amount))}
        </p>
        <p className="text-xs text-text-faint tabular-nums">Balance {formatPKR(t.balanceAfter)}</p>
        <button type="button" className="text-xs text-text-muted underline hover:text-text" onClick={() => printReceipt(t, walletTypeLabels[t.type] ?? t.type, simulated)}>
          Receipt
        </button>
      </div>
    </li>
  );
}

export function WalletPage() {
  const { user } = useAuth();
  const isOwner = user?.role === 'ground_owner';
  const [balance, setBalance] = useState<number | null>(null);
  // null until the server says whether money moves are simulated (so the badge never flashes on a live site).
  const [demoMoney, setDemoMoney] = useState<boolean | null>(null);
  const [history, setHistory] = useState<PaginatedResponse<WalletTransaction> | null>(null);
  const [page, setPage] = useState(1);
  const [type, setType] = useState('');
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!user) return;
    let active = true;
    Promise.all([walletService.get(user.id), walletService.transactions(user.id, page, PAGE_SIZE, type || undefined)])
      .then(([overview, list]) => {
        if (!active) return;
        setError(false);
        setBalance(overview.balance);
        setDemoMoney(overview.demoMoney !== false);
        setHistory(list);
      })
      .catch(() => active && setError(true));
    return () => {
      active = false;
    };
  }, [user, page, tick, type]);

  const refresh = (next: number) => {
    setBalance(next);
    setPage(1);
    setTick((t) => t + 1);
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Wallet</h1>
        <p className="mt-1 text-sm text-text-muted">
          {isOwner
            ? 'What players paid through the wallet reaches you here once their session is completed.'
            : 'Pay for bookings instantly. Refunds for wallet payments come straight back here.'}
        </p>
        <div className="mt-2">
          <AskAssistant question={isOwner ? 'When do wallet payments reach me, and how do withdrawals work?' : 'How do wallet top-ups and refunds work?'}>
            Questions about your wallet? Ask the assistant
          </AskAssistant>
        </div>
      </div>

      {error ? (
        <ErrorState
          title="We couldn't load your wallet"
          onRetry={() => {
            setError(false);
            setTick((t) => t + 1);
          }}
        />
      ) : (
        <>
          <div className={['grid gap-6', isOwner ? 'lg:grid-cols-3' : 'lg:grid-cols-2'].join(' ')}>
            <Card>
              <CardHeader title="Balance" action={demoMoney === true ? <Badge tone="warning">Demo money</Badge> : undefined} />
              {balance === null ? (
                <Skeleton className="h-10 w-40" />
              ) : (
                <p className="text-3xl font-semibold tabular-nums text-text" data-testid="wallet-page-balance">
                  {formatPKR(balance)}
                </p>
              )}
            </Card>
            {isOwner && (
              <Card>
                <CardHeader title="Withdraw to bank" />
                {balance === null ? <Skeleton className="h-24" /> : demoMoney !== false ? <MoneyForm kind="withdraw" balance={balance} onDone={refresh} /> : <NoPayments />}
              </Card>
            )}
            <Card>
              <CardHeader title="Add money" description={isOwner ? 'Needed only to refund a completed wallet booking.' : undefined} />
              {balance === null ? (
                <Skeleton className="h-24" />
              ) : demoMoney !== false ? (
                <MoneyForm kind="topup" balance={balance} onDone={refresh} />
              ) : (
                <NoPayments />
              )}
            </Card>
          </div>

          <Card>
            <CardHeader
              title="Transactions"
              action={
                <select
                  aria-label="Transaction type"
                  className="rounded-lg border border-border bg-surface px-2 py-1 text-sm"
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value);
                    setPage(1);
                    setHistory(null);
                  }}
                >
                  <option value="">All types</option>
                  {Object.entries(FILTER_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              }
            />
            {!history ? (
              <div className="flex flex-col gap-3" role="status" aria-busy="true" aria-label="Loading transactions">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : history.total === 0 && type ? (
              <EmptyState icon={PiggyBank} title="No transactions of this type" description="Choose “All types” to see everything." />
            ) : history.total === 0 ? (
              <EmptyState
                icon={PiggyBank}
                title="No transactions yet"
                description={isOwner ? 'Earnings from wallet bookings will appear here.' : 'Top up to pay for your next booking in one tap.'}
              />
            ) : (
              <>
                <ul className="divide-y divide-border">
                  {history.data.map((t) => (
                    <TransactionRow key={t.id} t={t} simulated={demoMoney !== false} />
                  ))}
                </ul>
                {history.totalPages > 1 && (
                  <div className="mt-4">
                    <Pagination page={history.page} totalPages={history.totalPages} total={history.total} pageSize={history.pageSize} onPageChange={setPage} itemLabel="transactions" />
                  </div>
                )}
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

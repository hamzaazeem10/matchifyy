// The player's reliability at the top of My Bookings: a clear banner while booking is paused (with the end date),
// the score and tier, and an expandable breakdown with recent history and how to improve.
import { useEffect, useState } from 'react';
import { attendanceService, historyLabel, type MyReliability } from '@/services/attendanceService';

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'long', year: 'numeric' });

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: MyReliability | null };

export function ReliabilityStatus() {
  const [state, setState] = useState<State>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    attendanceService
      .myReliability()
      .then((data) => active && setState({ status: 'ready', data }))
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, []);

  if (state.status === 'loading') return <div aria-busy="true" className="h-12 animate-pulse rounded-xl bg-surface-raised" />;
  if (state.status === 'error') return <p className="text-sm text-text-muted">Your reliability score couldn’t be loaded right now.</p>;
  const r = state.data;
  if (!r) return null; // demo build

  return (
    <section aria-label="Your reliability" className="flex flex-col gap-3">
      {r.suspendedUntil && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
          Booking is paused until <strong>{dateLabel(r.suspendedUntil)}</strong> because of repeated no-shows. Your existing bookings are not affected.
        </p>
      )}
      <details className="rounded-xl border border-border bg-surface px-4 py-3">
        <summary className="cursor-pointer text-sm text-text">
          Reliability: <strong>{r.score}</strong>/100 · {r.tier}
          {r.isNew && <span className="text-text-muted"> (new player)</span>}
        </summary>
        <div className="mt-3 flex flex-col gap-3 text-sm text-text-muted">
          <p>
            {r.attended} attended · {r.noShows} no-shows · {r.lateCancellations} late cancellations
          </p>
          <p className="text-xs">{r.formula}</p>
          {r.history.length > 0 && (
            <ul className="flex flex-col gap-1" aria-label="Recent changes">
              {r.history.slice(0, 5).map((h) => (
                <li key={h.id}>
                  {dateLabel(h.at)}: {historyLabel(h.reason)}
                  {h.delta !== 0 && ` (${h.delta > 0 ? '+' : ''}${h.delta})`}
                </li>
              ))}
            </ul>
          )}
          <ul className="list-disc pl-5" aria-label="How to improve">
            {r.tips.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </details>
    </section>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Card, CardHeader } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import type { ChosenSlot } from '@/components/booking/BookingSummary';
import { discoveryService } from '@/services/discoveryService';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { CourtAvailability, FacilityDetail } from '@/types';

export interface SelectInitial {
  courtId?: string;
  date?: string;
  slotId?: string;
}

interface SelectStepProps {
  facility: FacilityDetail;
  chosen: ChosenSlot | null;
  initial: SelectInitial;
  onChoose: (chosen: ChosenSlot | null) => void;
  /** Bumped by the parent when a slot turned out to be taken, to refresh the list. */
  refreshKey: number;
  notice?: string | null;
}

type Loaded = { key: string; status: 'ready'; data: CourtAvailability[] } | { key: string; status: 'error' };

const chip = (selected: boolean) =>
  [
    'rounded-2xl border px-4 py-2.5 text-sm font-medium transition-colors not-dark:rounded-full not-dark:px-5',
    selected ? 'border-brand bg-brand text-on-brand shadow-[0_8px_18px_-10px_var(--color-brand)]' : 'border-border bg-surface-raised text-text-muted hover:border-brand/60 hover:bg-brand-soft hover:text-brand dark:hover:border-text dark:hover:bg-surface-raised dark:hover:text-text',
  ].join(' ');

export function SelectStep({ facility, chosen, initial, onChoose, refreshKey, notice }: SelectStepProps) {
  const sports = [...new Map(facility.courts.map((c) => [c.sport.id, c.sport])).values()];
  const initialCourt = facility.courts.find((c) => c.id === (chosen?.court.id ?? initial.courtId)) ?? facility.courts[0];

  const [sportId, setSportId] = useState(initialCourt?.sport.id ?? sports[0]?.id);
  const [courtId, setCourtId] = useState<string | undefined>(initialCourt?.id);
  const days = Math.min(facility.rules.advanceBookingDays, 14);
  const dates = Array.from({ length: days }, (_, i) => addDaysISO(todayISO(), i));
  const [date, setDate] = useState(chosen?.date ?? (initial.date && dates.includes(initial.date) ? initial.date : dates[0]));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A slot arriving pre-picked (from the facility page, or when coming back from Review) is honoured once, on the first load.
  const preselect = useRef<string | undefined>(chosen?.slot.id ?? initial.slotId);
  const onChooseRef = useRef(onChoose);
  useEffect(() => {
    onChooseRef.current = onChoose;
  });
  const key = `${facility.id}|${date}|${refreshKey}|${attempt}`;

  // Live availability: re-checked every 30 s while the page is visible (and right away when it becomes visible again),
  // without a loading flash. If the slot the player picked has gone, they're told before they reach payment.
  const [takenNotice, setTakenNotice] = useState<string | null>(null);
  // Picking another slot clears the warning (adjusted while rendering, not in an effect).
  if (chosen && takenNotice) setTakenNotice(null);
  const chosenRef = useRef(chosen);
  useEffect(() => {
    chosenRef.current = chosen;
  });
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      discoveryService
        .getAvailability(facility.id, date)
        .then((data) => {
          if (!active) return;
          setLoaded((prev) => (prev && prev.key === key ? { key, status: 'ready', data } : prev));
          const picked = chosenRef.current;
          if (picked && picked.date === date && !data.some((c) => c.slots.some((s) => s.id === picked.slot.id))) {
            setTakenNotice('The slot you picked was just taken. Please choose another time.');
            onChooseRef.current(null);
          }
        })
        .catch(() => undefined); // a failed background refresh keeps what's on screen
    };
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [facility.id, date, key]);

  const court = facility.courts.find((c) => c.id === courtId);
  const courtsForSport = facility.courts.filter((c) => c.sport.id === sportId);

  useEffect(() => {
    let active = true;
    discoveryService
      .getAvailability(facility.id, date)
      .then((data) => {
        if (!active) return;
        setLoaded({ key, status: 'ready', data });
        if (preselect.current) {
          for (const c of data) {
            const slot = c.slots.find((s) => s.id === preselect.current);
            const picked = slot && facility.courts.find((x) => x.id === c.courtId);
            if (slot && picked) {
              setCourtId(picked.id);
              setSportId(picked.sport.id);
              onChooseRef.current({ court: picked, date, slot });
            }
          }
          preselect.current = undefined;
        }
      })
      .catch(() => active && setLoaded({ key, status: 'error' }));
    return () => {
      active = false;
    };
  }, [facility, date, key]);

  const current = loaded?.key === key ? loaded : null;
  const slots = current?.status === 'ready' ? (current.data.find((c) => c.courtId === courtId)?.slots ?? []) : [];

  return (
    <div className="flex flex-col gap-6">
      {(notice || takenNotice) && (
        <p role="alert" className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
          {notice || takenNotice}
        </p>
      )}

      {sports.length > 1 && (
        <Card>
          <CardHeader title="Sport" />
          <div role="group" aria-label="Choose a sport" className="flex flex-wrap gap-2">
            {sports.map((s) => (
              <button
                key={s.id}
                aria-pressed={s.id === sportId}
                className={chip(s.id === sportId)}
                onClick={() => {
                  setSportId(s.id);
                  setCourtId(facility.courts.find((c) => c.sport.id === s.id)?.id);
                  onChoose(null);
                }}
              >
                {s.name}
              </button>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Court" />
        <div role="radiogroup" aria-label="Choose a court" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {courtsForSport.map((c) => (
            <button
              key={c.id}
              role="radio"
              aria-checked={c.id === courtId}
              onClick={() => {
                setCourtId(c.id);
                onChoose(null);
              }}
              className={['rounded-xl border p-4 text-left transition-colors', c.id === courtId ? 'border-brand/50 bg-brand-soft' : 'border-border bg-surface-raised hover:border-brand/30'].join(' ')}
            >
              <span className="flex items-start justify-between gap-3">
                <span className="text-sm text-text">{c.name}</span>
                <span className="text-sm font-semibold tabular-nums text-text">{formatPKR(c.pricePerHour)}</span>
              </span>
              <span className="mt-1 block text-xs text-text-muted">
                {c.isIndoor ? 'Indoor' : 'Outdoor'}
                {c.surface ? ` · ${c.surface}` : ''}
                {c.capacity ? ` · up to ${c.capacity} players` : ''}
              </span>
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader title="Date and time" description={court ? `Open slots on ${court.name}` : undefined} />
        <div role="group" aria-label="Choose a date" className="mb-5 flex gap-2 relative overflow-x-auto pb-1">
          {dates.map((d) => (
            <button
              key={d}
              aria-pressed={d === date}
              className={['shrink-0', chip(d === date)].join(' ')}
              onClick={() => {
                setDate(d);
                onChoose(null);
              }}
            >
              {formatDateLabel(d)}
            </button>
          ))}
        </div>

        {!current ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" role="status" aria-busy="true" aria-label="Loading slots">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : current.status === 'error' ? (
          <ErrorState title="We couldn't load the open slots" onRetry={() => setAttempt((a) => a + 1)} />
        ) : slots.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">No open slots for this court on {formatDateLabel(date)}. Try another day or court.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" aria-label="Open slots">
            {slots.map((s) => {
              const selected = chosen?.slot.id === s.id;
              return (
                <li key={s.id}>
                  <button
                    aria-pressed={selected}
                    onClick={() => court && onChoose({ court, date, slot: s })}
                    className={['w-full text-left', chip(selected)].join(' ')}
                  >
                    <span className="block text-xs font-semibold">{formatTimeRange(s.startTime, s.endTime)}</span>
                    <span className="mt-0.5 block text-[11px] tabular-nums opacity-80">{formatPKR(s.price)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

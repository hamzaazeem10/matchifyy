import { useEffect, useRef, useState } from 'react';
import { Ban, CircleCheck, Lock, Plus } from 'lucide-react';
import { formatPKR, formatTime12, formatTimeRange } from '@/utils/formatters';
import { hasTimePassed, minutesToTime, timeToMinutes, todayISO } from '@/utils/slotTime';
import type { CourtWithDetails, Slot, SlotStatus } from '@/types';

const HOUR_WIDTH = 112; // px per hour
const ROW_HEIGHT = 72; // px per court
const DEFAULT_START = 8 * 60;
const DEFAULT_END = 22 * 60;

const blockStyles: Record<SlotStatus, string> = {
  available: 'border-brand/30 bg-brand-soft/70 text-brand hover:border-brand/60 hover:bg-brand-soft',
  booked: 'border-info/30 bg-info-soft text-info hover:border-info/60',
  blocked:
    'border-border bg-surface-raised text-text-faint hover:border-border-strong bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_srgb,var(--color-text)_5%,transparent)_6px_12px)]',
};
const labels: Record<SlotStatus, string> = { available: 'Available', booked: 'Booked', blocked: 'Blocked' };
const icons = { available: CircleCheck, booked: Lock, blocked: Ban } as const;

interface ScheduleGridProps {
  date: string;
  /** Courts in display order, with the slots that pass the current filters. */
  rows: { court: CourtWithDetails; slots: Slot[] }[];
  /** Every slot of each court that day, so empty-hour buttons never appear over a filtered-out slot. */
  occupiedByCourt: Record<string, Slot[]>;
  facilityNameFor: (groundId: string) => string;
  onSlotClick: (slot: Slot) => void;
  /** Leave out to make empty hours inert (front-desk staff can't create slots). */
  onCreate?: (courtId: string, startTime: string, endTime: string) => void;
}

/** Hours shown: 8 AM to 10 PM, widened to fit any earlier or later slot. */
function visibleRange(occupied: Record<string, Slot[]>): [number, number] {
  let start = DEFAULT_START;
  let end = DEFAULT_END;
  Object.values(occupied).forEach((list) =>
    list.forEach((s) => {
      start = Math.min(start, Math.floor(timeToMinutes(s.start_time) / 60) * 60);
      end = Math.max(end, Math.ceil(timeToMinutes(s.end_time) / 60) * 60);
    })
  );
  return [start, Math.min(end, 24 * 60)];
}

function hourLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Minutes since midnight now, refreshed every minute while the grid shows today. */
function useNowMinutes(active: boolean): number | null {
  const read = () => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  };
  const [now, setNow] = useState<number>(read);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(read()), 30_000);
    return () => window.clearInterval(id);
  }, [active]);
  return active ? now : null;
}

/**
 * Courts as rows, time as columns. Slots sit at their real start and length, so 90-minute or
 * off-the-hour slots line up correctly. Empty hours offer a one-click "create slot".
 */
export function ScheduleGrid({ date, rows, occupiedByCourt, facilityNameFor, onSlotClick, onCreate }: ScheduleGridProps) {
  const [rangeStart, rangeEnd] = visibleRange(occupiedByCourt);
  const hours: number[] = [];
  for (let m = rangeStart; m < rangeEnd; m += 60) hours.push(m);
  const trackWidth = hours.length * HOUR_WIDTH;
  const x = (minutes: number) => ((minutes - rangeStart) / 60) * HOUR_WIDTH;

  const isToday = date === todayISO();
  const isPastDay = date < todayISO();
  const now = useNowMinutes(isToday);
  const showNow = now !== null && now >= rangeStart && now <= rangeEnd;

  // Bring the useful part of the day into view: "now" on today, otherwise the first slot.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const firstSlotStart = rows.reduce<number | null>((min, r) => {
    r.slots.forEach((s) => {
      const t = timeToMinutes(s.start_time);
      if (min === null || t < min) min = t;
    });
    return min;
  }, null);
  const focusMinute = isToday && now !== null ? now - 60 : firstSlotStart;
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || focusMinute === null) return;
    el.scrollLeft = Math.max(0, ((focusMinute - rangeStart) / 60) * HOUR_WIDTH - 24);
    // Only when the day or its first slot changes, not every minute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, firstSlotStart, rangeStart]);

  return (
    <section aria-label="Schedule grid" className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div ref={scrollerRef} tabIndex={0} className="relative overflow-x-auto scroll-smooth motion-reduce:scroll-auto">
        <div style={{ width: 208 + trackWidth }} className="relative">
          {/* Hour header */}
          <div className="sticky top-0 z-20 flex border-b border-border bg-surface/95 backdrop-blur">
            <div className="sticky left-0 z-10 w-[208px] shrink-0 border-r border-border bg-surface px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-text-faint">
              Court
            </div>
            <div className="flex" style={{ width: trackWidth }}>
              {hours.map((m) => (
                <div key={m} style={{ width: HOUR_WIDTH }} className="border-l border-border/60 px-2 py-3 text-[11px] font-medium tabular-nums text-text-faint">
                  {hourLabel(m)}
                </div>
              ))}
            </div>
          </div>

          {rows.map(({ court, slots }) => {
            const occupied = occupiedByCourt[court.id] ?? [];
            const freeHours = isPastDay
              ? []
              : hours.filter((m) => {
                  // A slot must end by 23:59, so the 11 PM hour has no one-click create.
                  if (m + 60 > rangeEnd || m + 60 >= 24 * 60) return false;
                  if (isToday && hasTimePassed(date, minutesToTime(m))) return false;
                  return !occupied.some((s) => timeToMinutes(s.start_time) < m + 60 && timeToMinutes(s.end_time) > m);
                });

            return (
              <div
                key={court.id}
                role="group"
                aria-label={`${court.name}, ${facilityNameFor(court.ground_id)}`}
                className="flex border-b border-border/70 last:border-b-0"
                style={{ height: ROW_HEIGHT }}
              >
                <div className="sticky left-0 z-10 flex w-[208px] shrink-0 flex-col justify-center border-r border-border bg-surface px-4">
                  <span className="truncate text-sm font-semibold text-text">{court.name}</span>
                  <span className="truncate text-xs text-text-faint">
                    {court.sport.name} · {facilityNameFor(court.ground_id)}
                  </span>
                </div>

                <div className="relative" style={{ width: trackWidth }}>
                  {/* hour gridlines */}
                  {hours.map((m) => (
                    <div key={m} aria-hidden="true" className="absolute inset-y-0 border-l border-border/40" style={{ left: x(m) }} />
                  ))}

                  {onCreate && freeHours.map((m) => (
                    <button
                      key={`free-${m}`}
                      type="button"
                      onClick={() => onCreate(court.id, minutesToTime(m), minutesToTime(m + 60))}
                      aria-label={`Create a slot on ${court.name} from ${formatTime12(minutesToTime(m))} to ${formatTime12(minutesToTime(m + 60))}`}
                      className="group absolute inset-y-1.5 flex items-center justify-center rounded-lg border border-dashed border-transparent text-text-faint transition-colors hover:border-brand/40 hover:bg-brand-soft/30 hover:text-brand focus-visible:border-brand/60 focus-visible:text-brand"
                      style={{ left: x(m) + 4, width: HOUR_WIDTH - 8 }}
                    >
                      <Plus size={16} className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
                    </button>
                  ))}

                  {slots.map((slot) => {
                    const start = timeToMinutes(slot.start_time);
                    const width = Math.max(((timeToMinutes(slot.end_time) - start) / 60) * HOUR_WIDTH - 6, 28);
                    const Icon = icons[slot.status];
                    const showRange = width >= 170;
                    const compact = width < 60;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        onClick={() => onSlotClick(slot)}
                        title={`${formatTimeRange(slot.start_time, slot.end_time)} · ${labels[slot.status]} · ${formatPKR(slot.price)}`}
                        aria-label={`${court.name}, ${formatTimeRange(slot.start_time, slot.end_time)}, ${labels[slot.status]}, ${formatPKR(slot.price)}`}
                        className={[
                          'absolute inset-y-1.5 z-[1] flex flex-col justify-center overflow-hidden rounded-lg border px-2.5 text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.98] motion-reduce:transition-none',
                          blockStyles[slot.status],
                        ].join(' ')}
                        style={{ left: x(start) + 3, width }}
                      >
                        <span className="flex items-center gap-1 truncate text-xs font-semibold leading-tight">
                          <Icon size={12} aria-hidden="true" className="shrink-0" />
                          {showRange ? formatTimeRange(slot.start_time, slot.end_time) : formatTime12(slot.start_time)}
                        </span>
                        {!compact && (
                          <span className="mt-0.5 truncate text-[11px] tabular-nums opacity-80">
                            {slot.status === 'available' ? formatPKR(slot.price) : labels[slot.status]}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {showNow && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 top-0 z-[5] w-px bg-danger/70"
              style={{ left: 208 + x(now) }}
            >
              <span className="absolute -left-[18px] top-1 rounded bg-danger px-1.5 py-0.5 text-[10px] font-semibold text-on-brand">Now</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export function ScheduleLegend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-text-muted" aria-label="Legend">
      {(['available', 'booked', 'blocked'] as const).map((s) => {
        const Icon = icons[s];
        return (
          <li key={s} className="flex items-center gap-1.5">
            <span className={['flex h-5 w-5 items-center justify-center rounded border', blockStyles[s]].join(' ')}>
              <Icon size={11} aria-hidden="true" />
            </span>
            {labels[s]}
          </li>
        );
      })}
      <li className="flex items-center gap-1.5 text-text-faint">
        <span className="flex h-5 w-5 items-center justify-center rounded border border-dashed border-border-strong">
          <Plus size={11} aria-hidden="true" />
        </span>
        Click an empty hour to add a slot
      </li>
    </ul>
  );
}

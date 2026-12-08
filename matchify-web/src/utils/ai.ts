import type { DemandForecast, InjuryLevel, SlotSuggestion } from '@/types';

/** The booking page for a suggested slot, with the court, day and time already chosen. */
export const bookingLink = (s: SlotSuggestion) =>
  `/book/${s.facilityId}?${new URLSearchParams({ ...(s.courtId ? { court: s.courtId } : {}), date: s.date, slot: s.slotId }).toString()}`;

export const injuryTone = (level: InjuryLevel) => (level === 'Critical' ? 'danger' : level === 'High' ? 'warning' : level === 'Moderate' ? 'info' : 'brand');

/** Combines several facilities into one view: expected bookings add up, the heat map is averaged. */
export function combineForecasts(forecasts: DemandForecast[]) {
  const daily = new Map<string, { expected: number; booked: number; slots: number }>();
  const cells = new Map<string, { total: number; n: number }>();
  for (const f of forecasts) {
    for (const d of f.daily) {
      const x = daily.get(d.date) ?? { expected: 0, booked: 0, slots: 0 };
      daily.set(d.date, { expected: x.expected + d.expectedBookings, booked: x.booked + d.booked, slots: x.slots + d.slots });
    }
    for (const c of f.heatmap) {
      const k = `${c.dow}|${c.hour}`;
      const x = cells.get(k) ?? { total: 0, n: 0 };
      cells.set(k, { total: x.total + c.score, n: x.n + 1 });
    }
  }
  const days = [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v, expected: Math.round(v.expected * 10) / 10 }));
  const heat = new Map([...cells.entries()].map(([k, v]) => [k, v.total / v.n]));
  const top = [...heat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, score]) => {
    const [dow, hour] = k.split('|').map(Number);
    return { dow: dow!, hour: hour!, score };
  });
  return { days, heat, top };
}


import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { RangePreset } from '@/types';

export const presetLabels: Record<RangePreset, string> = {
  today: 'Today',
  last7: 'Last 7 days',
  week: 'This week',
  month: 'This month',
  custom: 'Custom',
};

const pad = (n: number) => String(n).padStart(2, '0');

/** Resolves a preset to concrete inclusive dates. "This week" is Monday to Sunday; "This month" is the whole calendar month. */
export function getRangeForPreset(preset: Exclude<RangePreset, 'custom'>, today: string = todayISO()): { from: string; to: string } {
  const [y, m, d] = today.split('-').map(Number);
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'last7':
      return { from: addDaysISO(today, -6), to: today };
    case 'week': {
      const daysSinceMonday = (new Date(y, m - 1, d).getDay() + 6) % 7;
      const monday = addDaysISO(today, -daysSinceMonday);
      return { from: monday, to: addDaysISO(monday, 6) };
    }
    case 'month': {
      const lastDay = new Date(y, m, 0).getDate();
      return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay)}` };
    }
  }
}

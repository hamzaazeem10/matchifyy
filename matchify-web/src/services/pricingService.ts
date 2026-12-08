import { api, ApiRequestError, isLive, mockDelay } from './api';
import { courtService } from './courtService';
import { groundService } from './groundService';
import type { IsoWeekday, PricePreview, PricingRule, PricingRuleInput } from '@/types';

/*
 * Peak / off-peak pricing rules (live when VITE_LIVE_MODULES includes "pricing").
 * Matching, the same in demo mode as on the server: the rule must be on, cover the slot's weekday, contain its
 * start time and (if dated) its date; a court's own rule beats a facility-wide one, then the newest wins.
 * percent: normal price x (1 + change/100), rounded; fixed: hourly price x the slot's length in hours.
 */

export const MAX_RULES_PER_FACILITY = 30;
export const WEEKDAYS: { day: IsoWeekday; short: string; long: string }[] = [
  { day: 1, short: 'Mon', long: 'Monday' },
  { day: 2, short: 'Tue', long: 'Tuesday' },
  { day: 3, short: 'Wed', long: 'Wednesday' },
  { day: 4, short: 'Thu', long: 'Thursday' },
  { day: 5, short: 'Fri', long: 'Friday' },
  { day: 6, short: 'Sat', long: 'Saturday' },
  { day: 7, short: 'Sun', long: 'Sunday' },
];

let store: PricingRule[] = [];
let nextId = 1;

const isoWeekday = (date: string): IsoWeekday => {
  const [y, m, d] = date.split('-').map(Number);
  return (((new Date(y, m - 1, d).getDay() + 6) % 7) + 1) as IsoWeekday;
};
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export function ruleFor(rules: PricingRule[], courtId: string, facilityId: string, date: string, start: string): PricingRule | undefined {
  const dow = isoWeekday(date);
  return rules
    .filter(
      (r) =>
        r.active &&
        r.facilityId === facilityId &&
        (!r.courtId || r.courtId === courtId) &&
        r.days.includes(dow) &&
        minutes(start) >= minutes(r.startTime) &&
        minutes(start) < minutes(r.endTime) &&
        (!r.validFrom || date >= r.validFrom) &&
        (!r.validTo || date <= r.validTo)
    )
    .sort((a, b) => Number(!!b.courtId) - Number(!!a.courtId) || b.createdAt.localeCompare(a.createdAt) || Number(b.id) - Number(a.id))[0];
}

export function applyRule(rule: Pick<PricingRule, 'adjustType' | 'adjustValue'> | undefined, base: number, start: string, end: string): number {
  if (!rule) return base;
  if (rule.adjustType === 'percent') return Math.max(0, Math.round(base * (1 + rule.adjustValue / 100)));
  return Math.round(rule.adjustValue * ((minutes(end) - minutes(start)) / 60));
}

/** Plain-language summary: "+25%", "−20%", "PKR 5,000/hr". */
export function describeAdjustment(r: Pick<PricingRule, 'adjustType' | 'adjustValue'>): string {
  if (r.adjustType === 'fixed') return `PKR ${Math.round(r.adjustValue).toLocaleString('en-US')}/hr`;
  return `${r.adjustValue > 0 ? '+' : '−'}${Math.abs(r.adjustValue)}%`;
}

export function describeDays(days: IsoWeekday[]): string {
  const sorted = [...days].sort();
  if (sorted.length === 7) return 'Every day';
  if (sorted.join() === '1,2,3,4,5') return 'Weekdays';
  if (sorted.join() === '6,7') return 'Weekends';
  return sorted.map((d) => WEEKDAYS[d - 1].short).join(', ');
}

/** Same checks as the server, so the form's messages match. */
export function validateRule(input: PricingRuleInput): Partial<Record<keyof PricingRuleInput, string>> {
  const errors: Partial<Record<keyof PricingRuleInput, string>> = {};
  if (!input.facilityId) errors.facilityId = 'Choose a facility.';
  if (input.name.trim().length < 2) errors.name = 'Give the rule a name.';
  else if (input.name.trim().length > 60) errors.name = 'Keep the name under 60 characters.';
  if (input.days.length === 0) errors.days = 'Choose at least one day.';
  if (!input.startTime) errors.startTime = 'Start time is required.';
  if (!input.endTime) errors.endTime = 'End time is required.';
  else if (input.startTime && minutes(input.endTime) <= minutes(input.startTime)) errors.endTime = 'End time must be after the start time.';
  if (!Number.isFinite(input.adjustValue)) errors.adjustValue = 'Enter a number.';
  else if (input.adjustType === 'percent') {
    if (input.adjustValue === 0) errors.adjustValue = 'Use a change other than 0%.';
    else if (input.adjustValue < -90 || input.adjustValue > 300) errors.adjustValue = 'Use a change between -90% and +300%.';
  } else if (input.adjustValue <= 0) errors.adjustValue = 'Enter an hourly price above zero.';
  if (input.validFrom && input.validTo && input.validTo < input.validFrom) errors.validTo = 'The end date must be on or after the start date.';
  return errors;
}

function toRule(input: PricingRuleInput, id: string, createdAt: string, active: boolean): PricingRule {
  const facility = groundService.getSnapshot().find((f) => f.id === input.facilityId);
  if (!facility) throw new ApiRequestError('Facility not found.', 404);
  const court = input.courtId ? courtService.getSnapshot().find((c) => c.id === input.courtId && c.ground_id === input.facilityId) : undefined;
  if (input.courtId && !court) throw new ApiRequestError('That court isn’t at this facility.', 400);
  return {
    id,
    facilityId: facility.id,
    facilityName: facility.name,
    ...(court ? { courtId: court.id, courtName: court.name } : {}),
    name: input.name.trim(),
    days: [...new Set(input.days)].sort() as IsoWeekday[],
    startTime: input.startTime,
    endTime: input.endTime,
    adjustType: input.adjustType,
    adjustValue: input.adjustValue,
    ...(input.validFrom ? { validFrom: input.validFrom } : {}),
    ...(input.validTo ? { validTo: input.validTo } : {}),
    active,
    createdAt,
    openSlots: 0,
  };
}

function check(input: PricingRuleInput) {
  const errors = validateRule(input);
  const first = Object.values(errors)[0];
  if (first) throw new ApiRequestError(first, 400);
}

export const pricingService = {
  /** Demo mode: the rules as they stand (slot creation reads them). */
  peekRules: () => store,

  async list(facilityId?: string): Promise<PricingRule[]> {
    if (!isLive('pricing')) return mockDelay(store.filter((r) => !facilityId || facilityId === 'all' || r.facilityId === facilityId), 250);
    return api.get<PricingRule[]>('/pricing/rules', { params: { facility_id: facilityId } });
  },

  async create(input: PricingRuleInput): Promise<PricingRule> {
    if (!isLive('pricing')) {
      check(input);
      if (store.filter((r) => r.facilityId === input.facilityId).length >= MAX_RULES_PER_FACILITY) {
        throw new ApiRequestError(`A facility can have up to ${MAX_RULES_PER_FACILITY} pricing rules. Remove one you no longer use.`, 400);
      }
      const rule = toRule(input, String(nextId++), new Date().toISOString(), input.active ?? true);
      store = [...store, rule];
      return mockDelay(rule, 300);
    }
    return api.post<PricingRule>('/pricing/rules', input);
  },

  async update(id: string, input: PricingRuleInput): Promise<PricingRule> {
    if (!isLive('pricing')) {
      check(input);
      const existing = store.find((r) => r.id === id);
      if (!existing) throw new ApiRequestError('That pricing rule no longer exists.', 404);
      const rule = toRule(input, id, existing.createdAt, input.active ?? existing.active);
      store = store.map((r) => (r.id === id ? rule : r));
      return mockDelay(rule, 300);
    }
    return api.put<PricingRule>(`/pricing/rules/${id}`, input);
  },

  async setActive(id: string, active: boolean): Promise<PricingRule> {
    if (!isLive('pricing')) {
      const existing = store.find((r) => r.id === id);
      if (!existing) throw new ApiRequestError('That pricing rule no longer exists.', 404);
      const rule = { ...existing, active };
      store = store.map((r) => (r.id === id ? rule : r));
      return mockDelay(rule, 250);
    }
    return api.patch<PricingRule>(`/pricing/rules/${id}/status`, { active });
  },

  async remove(id: string): Promise<{ success: true }> {
    if (!isLive('pricing')) {
      store = store.filter((r) => r.id !== id);
      return mockDelay({ success: true as const }, 250);
    }
    return api.delete<{ success: true }>(`/pricing/rules/${id}`);
  },

  /** Re-prices the facility's open upcoming slots from the current rules. */
  async apply(facilityId: string): Promise<{ updated: number }> {
    if (!isLive('pricing')) {
      const { slotService } = await import('./slotService');
      return mockDelay({ updated: slotService.repriceOpenSlots(facilityId, store) }, 350);
    }
    return api.post<{ updated: number }>('/pricing/apply', { facilityId });
  },

  /** What a slot would cost under the rules, for the slot form. */
  async preview(courtId: string, date: string, startTime: string, endTime: string, price: number): Promise<PricePreview> {
    if (!isLive('pricing')) {
      const court = courtService.getSnapshot().find((c) => c.id === courtId);
      const rule = court ? ruleFor(store, courtId, court.ground_id, date, startTime) : undefined;
      return { price: applyRule(rule, price, startTime, endTime), ...(rule ? { rule: { id: rule.id, name: rule.name } } : {}) };
    }
    return api.get<PricePreview>('/pricing/preview', { params: { court_id: courtId, date, start_time: startTime, end_time: endTime, price } });
  },
};

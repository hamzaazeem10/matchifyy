// No-show & attendance (6.8): the pure rules. computeCancellation at its boundaries, policy validation, the ladder.
import { describe, expect, it } from 'vitest';
import { cancellationPolicySchema, computeCancellation, suspensionDaysFor, type CancellationPolicy } from '../src/attendance/rules.js';

const START = new Date('2026-12-20T14:00:00Z'); // 19:00 in Pakistan
const at = (hoursBefore: number, minutes = 0) => new Date(START.getTime() - hoursBefore * 3_600_000 - minutes * 60_000);
const free24: CancellationPolicy = { freeHours: 24, tiers: [] };
const tiered: CancellationPolicy = { freeHours: 24, tiers: [{ hoursBefore: 12, refundPercent: 50 }, { hoursBefore: 2, refundPercent: 25 }] };
const run = (policy: CancellationPolicy, now: Date, status = 'Confirmed', amount = 3000) => computeCancellation({ status, startsAt: START, amount, policy }, now);

describe('computeCancellation', () => {
  it.each([
    ['1 min before the free cutoff', free24, at(24, 1), true, 100, 'free'],
    ['exactly at the free cutoff (inclusive)', free24, at(24), true, 100, 'free'],
    ['1 min after the free cutoff', free24, at(23, 59), false, 0, 'cutoff_passed'],
    ['exactly at a tier cutoff', tiered, at(12), true, 50, 'partial'],
    ['1 min after a tier cutoff falls to the next tier', tiered, at(11, 59), true, 25, 'partial'],
    ['exactly at the last tier', tiered, at(2), true, 25, 'partial'],
    ['1 min after the last tier', tiered, at(1, 59), false, 0, 'cutoff_passed'],
    ['at the start', tiered, START, false, 0, 'started'],
    ['after the start', tiered, at(-1), false, 0, 'started'],
    ['no free cancellation at all', { freeHours: 0, tiers: [] }, at(100), false, 0, 'no_free_cancellation'],
    ['tiers only, no free window', { freeHours: 0, tiers: [{ hoursBefore: 6, refundPercent: 40 }] }, at(10), true, 40, 'partial'],
  ] as const)('%s', (_label, policy, now, allowed, pct, reason) => {
    const o = run(policy as CancellationPolicy, now);
    expect(o).toMatchObject({ allowed, refundPercent: pct, reason, refundAmount: (3000 * pct) / 100 });
  });

  it('refuses bookings that are no longer active, and rounds the refund to whole rupees', () => {
    expect(run(free24, at(48), 'Cancelled').reason).toBe('not_cancellable');
    expect(run(free24, at(48), 'Completed').allowed).toBe(false);
    expect(run(tiered, at(12), 'Pending', 1999).refundAmount).toBe(1000); // 999.5 -> 1000
  });

  it('does not depend on tier order as stored', () => {
    const reversed = { freeHours: 24, tiers: [...tiered.tiers].reverse() };
    expect(run(reversed, at(12)).refundPercent).toBe(50);
  });
});

describe('cancellation policy validation', () => {
  const parse = (v: unknown) => cancellationPolicySchema.safeParse(v);
  it('accepts a sensible policy and fills empty tiers', () => {
    expect(parse(tiered).success).toBe(true);
    expect(parse({ freeHours: 12 })).toMatchObject({ success: true, data: { tiers: [] } });
  });
  it.each([
    ['tier inside the free window', { freeHours: 12, tiers: [{ hoursBefore: 12, refundPercent: 50 }] }],
    ['tiers out of order', { freeHours: 24, tiers: [{ hoursBefore: 2, refundPercent: 50 }, { hoursBefore: 12, refundPercent: 25 }] }],
    ['a later tier refunding more', { freeHours: 24, tiers: [{ hoursBefore: 12, refundPercent: 25 }, { hoursBefore: 2, refundPercent: 50 }] }],
    ['100% tier', { freeHours: 24, tiers: [{ hoursBefore: 12, refundPercent: 100 }] }],
    ['negative hours', { freeHours: -1, tiers: [] }],
    ['fractional hours', { freeHours: 1.5, tiers: [] }],
    ['unknown field', { freeHours: 24, tiers: [], fee: 500 }],
    ['too many tiers', { freeHours: 100, tiers: [50, 40, 30, 20, 10].map((h, i) => ({ hoursBefore: h, refundPercent: 90 - i * 10 })) }],
  ])('rejects %s', (_label, v) => expect(parse(v).success).toBe(false));
});

describe('penalty ladder', () => {
  it('gets longer with each suspension and then stays at the longest', () => {
    expect([0, 1, 2, 3, 9].map(suspensionDaysFor)).toEqual([7, 14, 30, 30, 30]);
  });
});

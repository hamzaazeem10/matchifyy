/**
 * No-show & attendance (6.8): the one place for cancellation-policy and penalty rules. Everything here is pure (no
 * database), so it is unit-tested directly. Times are compared as UTC instants; slots are stored as Pakistan
 * (Asia/Karachi, UTC+5) wall-clock times and converted before they reach these functions.
 */
import { z } from 'zod';

// ------------------------------------------------------------------ attendance and detection
/** How long after a session ends the owner may still record or correct attendance; after that only an admin can. */
export const ATTENDANCE_WINDOW_DAYS = 7;
/** A session with no attendance this long after it ended is flagged as a no-show by detectNoShows(). */
export const NO_SHOW_GRACE_MINUTES = 15;

// ------------------------------------------------------------------ penalty ladder
// DEFAULT VALUES: confirm against the FYP document before release.
export const PENALTIES = {
  /** The first no-show ever earns a warning notification (no restriction). */
  warnAfterNoShows: 1,
  /** This many no-shows inside the rolling window suspends booking... */
  suspendAfterNoShows: 3,
  windowDays: 30,
  /** ...for this many days: the first suspension, the second, and every one after that. */
  suspensionDays: [7, 14, 30] as const,
} as const;

export const suspensionDaysFor = (priorSuspensions: number) =>
  PENALTIES.suspensionDays[Math.min(priorSuspensions, PENALTIES.suspensionDays.length - 1)]!;

// ------------------------------------------------------------------ cancellation policy
export interface RefundTier {
  /** Applies when cancelling at least this many hours before the start... */
  hoursBefore: number;
  /** ...and refunds this share of the amount paid. */
  refundPercent: number;
}
export interface CancellationPolicy {
  /** Full refund when cancelling at least this many hours before the start (0 = no free cancellation). */
  freeHours: number;
  /** Partial refunds after the free window, latest cutoff last; nothing after the last one. */
  tiers: RefundTier[];
}

/** Used when neither the booking nor the facility has its own policy (same as today's 24-hour free cancellation). */
export const PLATFORM_DEFAULT_POLICY: CancellationPolicy = { freeHours: 24, tiers: [] };

const hours = (max: number) => z.number().int('Use whole hours.').min(0, 'Use 0 or more hours.').max(max, `At most ${max} hours.`);

/** What an owner may save. Tiers must sit inside the free window, get later and refund less each time. */
export const cancellationPolicySchema = z
  .object({
    freeHours: hours(168),
    tiers: z
      .array(z.object({ hoursBefore: hours(167), refundPercent: z.number().int().min(1, 'At least 1%.').max(99, 'At most 99%; use the free window for 100%.') }).strict())
      .max(4, 'Use at most 4 refund tiers.')
      .default([]),
  })
  .strict()
  .superRefine((p, ctx) => {
    p.tiers.forEach((t, i) => {
      if (t.hoursBefore >= p.freeHours) ctx.addIssue({ code: 'custom', path: ['tiers', i, 'hoursBefore'], message: 'A refund tier must start after the free-cancellation window.' });
      const prev = p.tiers[i - 1];
      if (prev && t.hoursBefore >= prev.hoursBefore) ctx.addIssue({ code: 'custom', path: ['tiers', i, 'hoursBefore'], message: 'List tiers from earliest to latest cutoff.' });
      if (prev && t.refundPercent >= prev.refundPercent) ctx.addIssue({ code: 'custom', path: ['tiers', i, 'refundPercent'], message: 'Each later tier must refund less.' });
    });
  });

export type CancellationReason = 'free' | 'partial' | 'cutoff_passed' | 'no_free_cancellation' | 'started' | 'not_cancellable';
export interface CancellationOutcome {
  allowed: boolean;
  refundPercent: number;
  refundAmount: number;
  reason: CancellationReason;
}
export interface CancellableBooking {
  status: string; // Pending | Confirmed | ...
  startsAt: Date; // UTC instant
  amount: number; // PKR
  policy: CancellationPolicy;
}

/**
 * Whether a player may cancel now and how much comes back. Boundaries are inclusive: cancelling exactly `freeHours`
 * before the start is still free, and exactly at a tier's cutoff still earns that tier. Money is not moved here.
 */
export function computeCancellation(b: CancellableBooking, now: Date): CancellationOutcome {
  const no = (reason: CancellationReason): CancellationOutcome => ({ allowed: false, refundPercent: 0, refundAmount: 0, reason });
  if (b.status !== 'Pending' && b.status !== 'Confirmed') return no('not_cancellable');
  const ms = b.startsAt.getTime() - now.getTime();
  if (ms <= 0) return no('started');
  const hoursLeft = ms / 3_600_000;
  const pct =
    b.policy.freeHours > 0 && hoursLeft >= b.policy.freeHours
      ? 100
      : ([...b.policy.tiers].sort((x, y) => y.hoursBefore - x.hoursBefore).find((t) => hoursLeft >= t.hoursBefore)?.refundPercent ?? 0);
  if (pct === 0) return no(b.policy.freeHours === 0 && b.policy.tiers.length === 0 ? 'no_free_cancellation' : 'cutoff_passed');
  return { allowed: true, refundPercent: pct, refundAmount: Math.round((b.amount * pct) / 100), reason: pct === 100 ? 'free' : 'partial' };
}

/** The player-facing sentence for a refused cancellation (kept the same as before 6.8). */
export function cancellationRefusal(o: CancellationOutcome, policy: CancellationPolicy): string {
  if (o.reason === 'no_free_cancellation') return 'This facility doesn’t offer free cancellation. Please contact them directly.';
  if (o.reason === 'not_cancellable') return 'This booking can no longer be cancelled.';
  return `Free cancellation ended ${policy.freeHours} hours before the session. Please contact the facility.`;
}

// ------------------------------------------------------------------ reliability explanation
/** The existing formula (database reliability_breakdown(), AI service and web app agree on it), spelled out. */
export const RELIABILITY_FORMULA =
  'score = 100 × (attended + 4 + 0.5 × on-time payments) ÷ (attended + 2 × no-shows + late cancellations + 2 × missed payments + 5 + 0.5 × on-time payments) + (average review − 3) × 4, kept within 0–100. New players start at 80.';

export function reliabilityTips(r: { noShows: number; attended: number; isNew: boolean; suspendedUntil: string | null; lateCancellations?: number; missedPayments?: number }): string[] {
  const tips: string[] = [];
  if (r.suspendedUntil) tips.push('Booking is paused until the date shown. Turning up to your next sessions restores your standing.');
  if (r.noShows > 0) tips.push('Cancel inside the free window instead of not turning up: a cancellation does not count as a no-show.');
  if ((r.lateCancellations ?? 0) > 0) tips.push('Cancel inside the free window: late cancellations lower your score a little.');
  if ((r.missedPayments ?? 0) > 0) tips.push('Send your bank transfer before the hold runs out: an unpaid hold lowers your score.');
  if (r.isNew) tips.push('Play a few sessions: every session you attend raises your score.');
  tips.push('Confirm attendance when Matchify reminds you, so the facility knows you are coming.');
  if (r.attended > 0 && r.noShows === 0) tips.push('Great record. Keep it up to stay in the Excellent tier.');
  return tips;
}

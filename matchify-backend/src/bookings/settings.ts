import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, type Queryable } from '../db.js';

export interface BookingSettings {
  autoConfirm: boolean;
  requireAdvancePayment: boolean;
  freeCancellationHours: number;
  advanceBookingDays: number;
  defaultSlotMinutes: number;
}

/** Used until an owner saves their own rules. Same as the web app's defaults. */
export const DEFAULT_SETTINGS: BookingSettings = {
  autoConfirm: false,
  requireAdvancePayment: false,
  freeCancellationHours: 24,
  advanceBookingDays: 30,
  defaultSlotMinutes: 60,
};

interface SettingsRow {
  auto_confirm: boolean;
  require_advance_payment: boolean;
  free_cancellation_hours: number;
  advance_booking_days: number;
  default_slot_minutes: number;
}

export async function ownerSettings(ownerId: string, db: Queryable = pool): Promise<BookingSettings> {
  const { rows } = await db.query<SettingsRow>('SELECT * FROM owner_booking_settings WHERE owner_id = $1', [ownerId]);
  const r = rows[0];
  if (!r) return { ...DEFAULT_SETTINGS };
  return {
    autoConfirm: r.auto_confirm,
    requireAdvancePayment: r.require_advance_payment,
    freeCancellationHours: r.free_cancellation_hours,
    advanceBookingDays: r.advance_booking_days,
    defaultSlotMinutes: r.default_slot_minutes,
  };
}

/** The part of an owner's rules that players see on the facility page. */
export function playerRules(s: BookingSettings) {
  return {
    autoConfirm: s.autoConfirm,
    requireAdvancePayment: s.requireAdvancePayment,
    freeCancellationHours: s.freeCancellationHours,
    advanceBookingDays: s.advanceBookingDays,
  };
}

const body = z.object({
  autoConfirm: z.boolean(),
  requireAdvancePayment: z.boolean(),
  freeCancellationHours: z.number().int().min(0, 'Use 0 to 168 hours.').max(168, 'Use 0 to 168 hours.'),
  advanceBookingDays: z.number().int().min(1, 'Allow booking at least 1 day ahead.').max(365, 'At most 365 days ahead.'),
  defaultSlotMinutes: z.number().int().min(15, 'Slots are 15 to 480 minutes.').max(480, 'Slots are 15 to 480 minutes.'),
});

export const ownerSettingsRouter = Router();
ownerSettingsRouter.use(requireAuth, requireRole('ground_owner'));

ownerSettingsRouter.get('/me/booking-settings', async (req, res) => {
  res.json(await ownerSettings(authOf(req).userId));
});

ownerSettingsRouter.put('/me/booking-settings', async (req, res) => {
  const s = body.parse(req.body);
  await pool.query(
    `INSERT INTO owner_booking_settings (owner_id, auto_confirm, require_advance_payment, free_cancellation_hours, advance_booking_days, default_slot_minutes)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (owner_id) DO UPDATE SET auto_confirm = $2, require_advance_payment = $3, free_cancellation_hours = $4,
       advance_booking_days = $5, default_slot_minutes = $6, updated_at = now()`,
    [authOf(req).userId, s.autoConfirm, s.requireAdvancePayment, s.freeCancellationHours, s.advanceBookingDays, s.defaultSlotMinutes],
  );
  res.json(await ownerSettings(authOf(req).userId));
});

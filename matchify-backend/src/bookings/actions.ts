import type { PoolClient } from 'pg';
import { conflict, notFound } from '../errors.js';
import { hhmm } from '../venues/access.js';
import { loadBooking, reference, type BookingRow } from './view.js';
import { refundSplit } from '../wallet/money.js';

/** "18:00" -> "6:00 PM" */
export function time12(time: string): string {
  const [h = 0, m = 0] = hhmm(time).split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Court 1, Sat 5 Dec, 6:00 PM" */
export function describe(r: Pick<BookingRow, 'court_name' | 'slot_date' | 'start_time'>): string {
  const d = new Date(`${r.slot_date}T00:00:00Z`);
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${r.court_name}, ${day}, ${time12(r.start_time)}`;
}

export const pkr = (n: number) => `PKR ${Math.round(Number(n)).toLocaleString('en-US')}`;

export async function notify(db: PoolClient, userId: string, title: string, message: string, bookingId?: string) {
  await db.query('SELECT 1 FROM create_notification($1, $2, $3, $4, $5)', [userId, 'booking', title, message, bookingId ?? null]);
}

/** The owner and every current member of staff at the booking's facility. */
export async function notifyFacility(db: PoolClient, b: Pick<BookingRow, 'owner_id' | 'ground_id' | 'booking_id'>, title: string, message: string) {
  const { rows } = await db.query<{ user_id: string }>(
    `SELECT $1::bigint AS user_id
     UNION SELECT user_id FROM facility_staff WHERE ground_id = $2 AND removed_at IS NULL`,
    [b.owner_id, b.ground_id],
  );
  for (const r of rows) await notify(db, r.user_id, title, message, b.booking_id);
}

/** Locks the booking row for the rest of the transaction and returns it with its details. */
export async function lockBooking(db: PoolClient, id: string): Promise<BookingRow> {
  const { rowCount } = await db.query('SELECT 1 FROM bookings WHERE booking_id = $1 FOR UPDATE', [id]);
  if (!rowCount) throw notFound('Booking not found. It may have been removed.');
  return loadBooking(id, db);
}

/**
 * Cancels a pending or confirmed booking and settles its money:
 *  - paid by wallet -> the full amount goes back to the player's wallet
 *  - paid in cash or by transfer -> marked refunded; the facility returns the money directly
 *  - not paid yet -> the pending payment is voided
 * A pending request cancelled by the owner is recorded as Rejected.
 */
/**
 * `refundAmount` (whole PKR) comes from attendance/rules.ts computeCancellation() for a player's late cancellation;
 * omitted means a full refund (owner/admin/system cancellations, free cancellations). It is capped at what was paid,
 * and any part kept back is credited to the owner as earnings, so the money stays accounted for.
 */
export async function cancelBooking(db: PoolClient, b: BookingRow, by: 'player' | 'owner' | 'admin', reason: string | null, refundAmount?: number, actorId: string | null = null) {
  if (b.booking_status !== 'Pending' && b.booking_status !== 'Confirmed') {
    throw conflict(`This booking is ${b.booking_status === 'Rejected' ? 'cancelled' : b.booking_status.toLowerCase()}, so it can’t be cancelled.`);
  }
  const paid = b.payment_status === 'Paid';
  const newStatus = by === 'owner' && b.booking_status === 'Pending' ? 'Rejected' : 'Cancelled';

  await db.query(
    `UPDATE bookings SET booking_status = $2, cancelled_at = CURRENT_TIMESTAMP, cancelled_by = $3, cancellation_reason = $4,
            payment_status = CASE WHEN $5 THEN 'Refunded' ELSE payment_status END
      WHERE booking_id = $1`,
    [b.booking_id, newStatus, by, reason, paid],
  );

  let paidAmount = Math.round(Number(b.payment_amount ?? b.amount));
  if (b.payment_id && paid && b.payment_method === 'Bank Transfer') {
    // A bank transfer may have paid only the advance: refunds are worked out on what the venue actually received.
    const { rows } = await db.query<{ received: string }>(
      `SELECT CASE WHEN balance_received_at IS NULL THEN coalesce(approved_amount, amount) ELSE amount END AS received FROM payments WHERE payment_id = $1`,
      [b.payment_id],
    );
    paidAmount = Math.round(Number(rows[0]?.received ?? paidAmount));
  }
  const { refund } = refundSplit(paidAmount, refundAmount);
  if (b.payment_id && paid) {
    // refunded_amount: what goes back to the player; the venue keeps the rest (payment_kept() in the database).
    await db.query(
      `UPDATE payments SET payment_status = 'Refunded', refunded_amount = $2, refunded_at = now(), updated_at = CURRENT_TIMESTAMP WHERE payment_id = $1`,
      [b.payment_id, refund],
    );
    if (b.payment_method === 'Wallet') {
      // ledger_key('refund:<payment>') makes this happen at most once per payment, whatever retries or races occur.
      if (refund > 0) {
        await db.query(`SELECT 1 FROM wallet_post($1, $2, 'refund', $3, ledger_key($4), $5)`, [
          b.user_id, refund, b.booking_id, `refund:${b.payment_id}`,
          `Refund for booking ${reference(b.booking_id)}${refund < paidAmount ? ` (${Math.round((refund * 100) / paidAmount)}%)` : ''}`,
        ]);
      }
      if (refund < paidAmount) {
        await db.query(`SELECT 1 FROM wallet_post($1, $2, 'earning', $3, ledger_key($4), $5)`, [
          b.owner_id, paidAmount - refund, b.booking_id, `earning:${b.payment_id}`, `Late-cancellation share of booking ${reference(b.booking_id)}`,
        ]);
      }
    }
  } else if (b.payment_id && (b.payment_status === 'Pending' || b.payment_status === 'Submitted')) {
    await db.query(`UPDATE payments SET payment_status = 'Cancelled', updated_at = CURRENT_TIMESTAMP WHERE payment_id = $1`, [b.payment_id]);
  }
  if (b.payment_id && b.payment_method === 'Bank Transfer') {
    // The manual-payment audit trail (migration 020). A transfer the venue hadn't verified is settled between them.
    const note = paid
      ? `Cancelled by ${by}; the venue returns ${pkr(refund)} directly.`
      : b.payment_status === 'Submitted'
        ? `Cancelled by ${by} before the venue verified the transfer; any refund is settled with the venue directly.`
        : `Cancelled by ${by}.`;
    await db.query(
      `INSERT INTO payment_events (payment_id, booking_id, actor_id, actor_role, event, amount, note) VALUES ($1, $2, $3, $4, 'cancelled', $5, $6)`,
      [b.payment_id, b.booking_id, actorId, by, paid ? refund : null, note],
    );
  } else if (b.payment_id && paid) {
    // Cash or wallet: the payment history records the refund (who cancelled, when, how much goes back).
    await db.query(
      `INSERT INTO payment_events (payment_id, booking_id, actor_id, actor_role, event, amount, note) VALUES ($1, $2, $3, $4, 'refunded', $5, $6)`,
      [b.payment_id, b.booking_id, actorId, by, refund, b.payment_method === 'Wallet' ? `Cancelled by ${by}; ${pkr(refund)} returned to the player’s wallet.` : `Cancelled by ${by}; the venue returns ${pkr(refund)} directly.`],
    );
  }

  const refundNote = !paid
    ? ''
    : b.payment_method === 'Wallet'
      ? ` ${pkr(refund)} was returned to your wallet.`
      : refund < paidAmount
        ? ` The facility will return ${pkr(refund)} of your ${pkr(paidAmount)} payment.`
        : ' The facility will return your payment.';

  if (by === 'player') {
    await notifyFacility(db, b, 'Booking cancelled', `${b.first_name} cancelled ${describe(b)} (${reference(b.booking_id)}). The slot is available again.`);
  } else {
    await notify(
      db,
      b.user_id,
      newStatus === 'Rejected' ? 'Booking request declined' : 'Booking cancelled',
      `${b.ground_name} ${newStatus === 'Rejected' ? 'declined' : 'cancelled'} ${describe(b)}.${refundNote}`,
      b.booking_id,
    );
  }
  // A match played on this booking is off too; its players are told.
  await db.query('SELECT settle_due_matches()');
  return newStatus;
}

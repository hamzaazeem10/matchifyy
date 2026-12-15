import { api, ApiRequestError, isLive, mockDelay } from './api';
import { courtService } from './courtService';
import { groundService } from './groundService';
import { eventBus } from './eventBus';
import { isFacilityVisible } from '@/data/moderation';
import { notificationService } from './notificationService';
import { settingsService } from './settingsService';
import { slotService } from './slotService';
import { postMockWallet } from './walletService';
import { mockCredentials } from '@/data/mockCredentials';
import { createSeedBookings } from '@/data/bookingsData';
import { addDaysISO, hasTimePassed, todayISO } from '@/utils/slotTime';
import { formatDateLabel, formatPKR, formatTime12, formatTimeRange } from '@/utils/formatters';
import { checkInOf, normaliseCheckInCode, pkTime } from '@/utils/bookingLifecycle';
import type {
  AuthUser,
  BookingCheck,
  BookingCounts,
  BookingListResult,
  BookingOutcome,
  BookingQuery,
  BookingStatus,
  BookingWithDetails,
  CreateBookingRequest,
  CreateBookingResult,
  PaymentStatus,
} from '@/types';

// ---------------------------------------------------------------------------
// MOCK STORE. The real backend filters, sorts and paginates on the server and
// enforces every transition rule below (the database functions confirm_booking
// and cancel_booking own the truth). The UI treats a rejection as authoritative.
// ---------------------------------------------------------------------------

/** Live when VITE_LIVE_MODULES includes 'bookings' (or 'all'). */
const bookingsMock = () => !isLive('bookings');

let store: BookingWithDetails[] | null = null;

function bookings(): BookingWithDetails[] {
  if (!store) {
    store = createSeedBookings(slotService.getSnapshot(), courtService.getSnapshot(), groundService.getSnapshot());
  }
  return store;
}

function clone(b: BookingWithDetails): BookingWithDetails {
  return { ...b, payment: { ...b.payment }, history: b.history.map((e) => ({ ...e })) };
}

function find(id: string): BookingWithDetails {
  const booking = bookings().find((b) => b.id === id);
  if (!booking) throw new ApiRequestError('Booking not found. It may have been removed.', 404);
  return booking;
}


// Bookings made through the app in this session (as opposed to seeded history), and finished payment attempts.
const appCreated = new Set<string>();
const attempts = new Map<string, CreateBookingResult>();

const randomId = () => Math.random().toString(36).slice(2, 10);

function nextReference(): string {
  const highest = bookings().reduce((max, b) => Math.max(max, Number(b.reference.replace(/\D/g, '')) || 0), 10000);
  return `BK-${highest + 1}`;
}

/** Mock-only: a refunded wallet payment goes back to the player's wallet. */
function refundToWallet(b: BookingWithDetails): void {
  if (b.payment.method !== 'wallet') return;
  postMockWallet(b.player_id, b.payment.amount, 'refund', `refund:${b.payment.id}`, `Refund for booking ${b.reference}`, { id: b.id, reference: b.reference });
}

function describeSlot(b: BookingWithDetails): string {
  return `${b.courtName}, ${formatDateLabel(b.booking_date)} ${formatTimeRange(b.start_time, b.end_time)}`;
}

// Mock-only check-in codes, one per booking (the backend makes them with a cryptographic random source).
const mockCodes = new Map<string, string>();
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function mockCode(id: string): string {
  let code = mockCodes.get(id);
  if (!code) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    code = Array.from(bytes, (n) => CODE_ALPHABET[n % 32]).join('');
    mockCodes.set(id, code);
  }
  return code;
}
/** Mock-only: the player's own view of a booking includes their code once the venue has confirmed it. */
function withPlayerCode(b: BookingWithDetails): BookingWithDetails {
  const checkIn = checkInOf(b);
  if (checkIn.state === 'awaiting_confirmation' || (checkIn.state === 'closed' && b.status !== 'completed')) return { ...b, checkIn };
  const code = mockCode(b.id);
  return { ...b, checkIn: { ...checkIn, code: `${code.slice(0, 4)}-${code.slice(4)}` } };
}

export const DEFAULT_PAGE_SIZE = 10;

function matches(b: BookingWithDetails, q: BookingQuery, ignoreStatus: boolean): boolean {
  if (!ignoreStatus && q.status && q.status !== 'all' && b.status !== q.status) return false;
  if (q.paymentStatus && q.paymentStatus !== 'all' && b.payment.status !== q.paymentStatus) return false;
  if (q.facilityId && q.facilityId !== 'all' && b.ground_id !== q.facilityId) return false;
  if (q.courtId && q.courtId !== 'all' && b.court_id !== q.courtId) return false;
  if (q.sportId && q.sportId !== 'all') {
    const court = courtService.getSnapshot().find((c) => c.id === b.court_id);
    if (court?.sport_id !== q.sportId) return false;
  }
  if (q.from && b.booking_date < q.from) return false;
  if (q.to && b.booking_date > q.to) return false;
  if (q.search?.trim()) {
    const needle = q.search.trim().toLowerCase();
    const digits = needle.replace(/\D/g, '');
    const haystack = [b.reference, b.player_name, b.facilityName, b.courtName, b.sportName].join(' ').toLowerCase();
    const phoneHit = digits.length >= 3 && b.playerPhone.replace(/\D/g, '').includes(digits);
    if (!haystack.includes(needle) && !phoneHit) return false;
  }
  return true;
}

function sortBookings(list: BookingWithDetails[], sort: BookingQuery['sort']): BookingWithDetails[] {
  const key = (b: BookingWithDetails) => `${b.booking_date}${b.start_time}`;
  const copy = [...list];
  switch (sort) {
    case 'date_asc':
      return copy.sort((a, b) => key(a).localeCompare(key(b)));
    case 'amount_desc':
      return copy.sort((a, b) => b.total_amount - a.total_amount || key(b).localeCompare(key(a)));
    case 'amount_asc':
      return copy.sort((a, b) => a.total_amount - b.total_amount || key(b).localeCompare(key(a)));
    default:
      return copy.sort((a, b) => key(b).localeCompare(key(a)));
  }
}

/** Demo: another live booking of this player that overlaps the slot's hours. */
function clashFor(playerId: string, slot: { date: string; start_time: string; end_time: string }): BookingWithDetails | undefined {
  return bookings().find((b) => b.player_id === playerId && (b.status === 'pending' || b.status === 'confirmed') && b.booking_date === slot.date && b.start_time < slot.end_time && b.end_time > slot.start_time);
}
const clashMessage = (b: BookingWithDetails) => `You already have a booking at ${b.facilityName} from ${formatTime12(b.start_time)} to ${formatTime12(b.end_time)} that day.`;

export const bookingService = {
  /** Mock-only: a copy of every booking, so the payment service can derive payments from the same records. */
  getSnapshot(): BookingWithDetails[] {
    return bookings().map(clone);
  },

  /**
   * Creates a booking for a player. Every rule here is also enforced by the backend (`create_booking`,
   * `check_slot_availability`, `process_payment`); the UI treats a rejection as the final word.
   * A declined payment books nothing, so owners never see ghost bookings and the slot stays on offer.
   */
  async createBooking(player: AuthUser, req: CreateBookingRequest): Promise<CreateBookingResult> {
    if (bookingsMock()) {
      const repeated = attempts.get(req.idempotencyKey);
      if (repeated) return mockDelay({ ...repeated, booking: clone(repeated.booking) }, 300); // double-click / retry: same booking, never a second one

      const slot = slotService.getSnapshot().find((s) => s.id === req.slotId);
      const court = slot && courtService.getSnapshot().find((c) => c.id === slot.court_id);
      const facility = court && groundService.getSnapshot().find((f) => f.id === court.ground_id);
      if (!slot || !court || !facility) throw new ApiRequestError('That slot is no longer available.', 404);
      if (court.status !== 'active' || facility.status !== 'active' || !isFacilityVisible(facility.id)) throw new ApiRequestError('This court isn’t available for booking right now.', 409);

      const rules = settingsService.peekBookingSettings(facility.owner_id);
      if (slot.date > addDaysISO(todayISO(), rules.advanceBookingDays)) {
        throw new ApiRequestError(`${facility.name} accepts bookings up to ${rules.advanceBookingDays} days ahead.`, 422);
      }
      if (hasTimePassed(slot.date, slot.start_time)) throw new ApiRequestError('That slot has already started. Please choose a later time.', 409);
      if (slot.status !== 'available') throw new ApiRequestError('Sorry, that slot was just booked by someone else. Please choose another time.', 409);
      const clash = clashFor(player.id, slot);
      if (clash) throw new ApiRequestError(clashMessage(clash), 422);
      if (req.expectedAmount !== undefined && req.expectedAmount !== slot.price) {
        throw new ApiRequestError(`The price of this slot changed from ${formatPKR(req.expectedAmount)} to ${formatPKR(slot.price)}. Please go back, pick the time again and check the new price.`, 422);
      }
      if (req.method === 'cash' && rules.requireAdvancePayment) {
        throw new ApiRequestError('This facility needs payment up front. Please pay from your wallet or by bank transfer.', 422);
      }

      // Matchify takes no card payments (the backend refuses them too); old card payments still show in history.
      if (req.method === 'card') throw new ApiRequestError('Card payments aren’t available. Pay from your wallet, by bank transfer, or at the venue.', 422);
      const reference = nextReference();
      const id = `bkg_new_${randomId()}`;
      // The wallet is charged first; if the balance is short nothing is booked and the slot stays on offer.
      const walletTx =
        req.method === 'wallet'
          ? postMockWallet(player.id, -slot.price, 'booking_payment', `pay:${req.idempotencyKey}`, `Payment for booking ${reference}`, { id, reference })
          : null;
      const paymentStatus: PaymentStatus = req.method === 'wallet' ? 'paid' : 'pending';

      // Bank transfers wait for the money to arrive; otherwise the owner's rule decides.
      const outcome: BookingOutcome = req.method === 'bank_transfer' ? 'awaiting_payment' : rules.autoConfirm ? 'confirmed' : 'awaiting_owner';
      const status: BookingStatus = outcome === 'confirmed' ? 'confirmed' : 'pending';
      const now = new Date().toISOString();

      const history: BookingWithDetails['history'] = [{ id: 'e1', label: 'Booking requested', at: now, tone: 'neutral' }];
      if (paymentStatus === 'paid') history.push({ id: 'e2', label: 'Payment received', at: now, tone: 'success' });
      if (outcome === 'confirmed') history.push({ id: 'e3', label: 'Confirmed automatically', at: now, tone: 'success' });

      const booking: BookingWithDetails = {
        id,
        reference,
        slot_id: slot.id,
        court_id: court.id,
        ground_id: facility.id,
        player_id: player.id,
        player_name: player.full_name,
        status,
        total_amount: slot.price,
        created_at: now,
        booking_date: slot.date,
        start_time: slot.start_time,
        end_time: slot.end_time,
        facilityName: facility.name,
        courtName: court.name,
        sportName: court.sport.name,
        playerPhone: mockCredentials.findById(player.id)?.phone ?? '',
        playerEmail: player.email,
        payment: {
          id: `pay_new_${randomId()}`,
          method: req.method,
          status: paymentStatus,
          amount: slot.price,
          transactionRef: walletTx ? `WAL-${walletTx.id}` : paymentStatus === 'paid' ? `TXN-${100000 + Math.floor(Math.random() * 900000)}` : undefined,
          createdAt: now,
        },
        attendance: 'upcoming',
        history,
      };

      // Everything below runs synchronously, so two players racing for the same slot can't both win.
      bookings().push(booking);
      slotService.markBooked(slot.id);
      appCreated.add(id);

      notificationService.push('ground_owner', {
        category: 'booking',
        title: 'New booking received',
        message: `${player.full_name} booked ${describeSlot(booking)}.`,
        actionPath: `/bookings/${id}`,
      });
      notificationService.push(player.role, {
        category: 'booking',
        title: outcome === 'confirmed' ? 'Booking confirmed' : 'Booking requested',
        message: `${facility.name}: ${describeSlot(booking)}${outcome === 'confirmed' ? ' is confirmed.' : ' is awaiting confirmation.'}`,
        actionPath: '/my-bookings',
      });

      const result: CreateBookingResult = { booking, outcome };
      attempts.set(req.idempotencyKey, result);
      return mockDelay({ ...result, booking: clone(booking) }, 500);
    }
    return api.post<CreateBookingResult>('/bookings', {
      slot_id: req.slotId,
      payment_method: req.method,
      idempotency_key: req.idempotencyKey,
      ...(req.expectedAmount !== undefined ? { expected_amount: req.expectedAmount } : {}),
    });
  },

  /** Would this slot book for this player right now? Asked when they pick a time, so they don't find out at payment. */
  async check(player: AuthUser, slotId: string): Promise<BookingCheck> {
    if (bookingsMock()) {
      const slot = slotService.getSnapshot().find((s) => s.id === slotId);
      const court = slot && courtService.getSnapshot().find((c) => c.id === slot.court_id);
      const facility = court && groundService.getSnapshot().find((f) => f.id === court.ground_id);
      if (!slot || !court || !facility) return mockDelay({ ok: false, problems: [{ code: 'unavailable', message: 'That slot is no longer available. Please choose another time.' }], price: null, cashAllowed: false }, 150);
      const rules = settingsService.peekBookingSettings(facility.owner_id);
      const problems: BookingCheck['problems'] = [];
      if (slot.date > addDaysISO(todayISO(), rules.advanceBookingDays)) problems.push({ code: 'too_far_ahead', message: `${facility.name} accepts bookings up to ${rules.advanceBookingDays} days ahead.` });
      else if (slot.status !== 'available' || hasTimePassed(slot.date, slot.start_time) || court.status !== 'active' || facility.status !== 'active' || !isFacilityVisible(facility.id))
        problems.push({ code: 'unavailable', message: 'That slot is no longer available. Please choose another time.' });
      const clash = clashFor(player.id, slot);
      if (clash) problems.push({ code: 'clash', message: clashMessage(clash) });
      return mockDelay({ ok: problems.length === 0, problems, price: slot.price, cashAllowed: !rules.requireAdvancePayment }, 150);
    }
    return api.get<BookingCheck>('/bookings/check', { params: { slot_id: slotId } });
  },

  /** A player's own bookings, newest session first. */
  async listForPlayer(player: AuthUser): Promise<BookingWithDetails[]> {
    if (bookingsMock()) {
      const mine = bookings().filter((b) => b.player_id === player.id);
      return mockDelay(mine.sort((a, b) => `${b.booking_date}${b.start_time}`.localeCompare(`${a.booking_date}${a.start_time}`)).map((b) => withPlayerCode(clone(b))), 350);
    }
    return api.get<BookingWithDetails[]>('/bookings/mine');
  },

  /** A player cancelling their own booking: only theirs, and only inside the facility's free-cancellation window. */
  async cancelByPlayer(player: AuthUser, id: string): Promise<BookingWithDetails> {
    if (bookingsMock()) {
      const booking = find(id);
      if (booking.player_id !== player.id) throw new ApiRequestError('You can only cancel your own bookings.', 403);
      // Status first: a finished or already-cancelled booking is "can't be cancelled", whatever the policy says.
      if (booking.status !== 'pending' && booking.status !== 'confirmed') throw new Error(`A ${booking.status} booking can’t be cancelled.`);

      const facility = groundService.getSnapshot().find((f) => f.id === booking.ground_id);
      const rules = settingsService.peekBookingSettings(facility?.owner_id ?? '');
      // 0 hours means the facility offers no free cancellation at all ("Not offered" in the owner's settings).
      if (rules.freeCancellationHours === 0) throw new Error('This facility doesn’t offer free cancellation. Please contact them directly.');
      const [y, m, d] = booking.booking_date.split('-').map(Number);
      const [h, min] = booking.start_time.split(':').map(Number);
      const hoursUntil = (new Date(y, m - 1, d, h, min).getTime() - Date.now()) / 3_600_000;
      if (hoursUntil < rules.freeCancellationHours) {
        throw new Error(`Free cancellation ended ${rules.freeCancellationHours} hours before the session. Please contact the facility.`);
      }
      return bookingService.cancel(id, 'player');
    }
    return api.patch<BookingWithDetails>(`/bookings/${id}/cancel`, {});
  },

  async list(query: BookingQuery = {}): Promise<BookingListResult> {
    if (bookingsMock()) {
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;

      const counts: BookingCounts = { all: 0, pending: 0, confirmed: 0, completed: 0, cancelled: 0 };
      bookings()
        .filter((b) => matches(b, query, true))
        .forEach((b) => {
          counts.all++;
          counts[b.status]++;
        });

      const filtered = sortBookings(bookings().filter((b) => matches(b, query, false)), query.sort);
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(1, query.page ?? 1), totalPages);

      return mockDelay(
        {
          data: filtered.slice((page - 1) * pageSize, page * pageSize).map(clone),
          page,
          pageSize,
          total,
          totalPages,
          counts,
        },
        400
      );
    }
    return api.get<BookingListResult>('/bookings', {
      params: {
        search: query.search,
        status: query.status,
        payment_status: query.paymentStatus,
        ground_id: query.facilityId,
        court_id: query.courtId,
        sport_id: query.sportId,
        from: query.from,
        to: query.to,
        sort: query.sort,
        page: query.page,
        page_size: query.pageSize,
      },
    });
  },

  async getById(id: string): Promise<BookingWithDetails> {
    if (bookingsMock()) return mockDelay(clone(find(id)), 300);
    return api.get<BookingWithDetails>(`/bookings/${id}`);
  },

  /** The live (non-cancelled) booking for a slot, used by "View booking" on the Slots page. */
  async getBySlotId(slotId: string): Promise<BookingWithDetails> {
    if (bookingsMock()) {
      const booking = bookings().find((b) => b.slot_id === slotId && b.status !== 'cancelled');
      if (!booking) throw new Error('No booking was found for this slot.');
      return mockDelay(clone(booking), 200);
    }
    return api.get<BookingWithDetails>('/bookings/by-slot', { params: { slot_id: slotId } });
  },

  async confirm(id: string): Promise<BookingWithDetails> {
    if (bookingsMock()) {
      const booking = find(id);
      if (booking.status !== 'pending') throw new Error('Only pending bookings can be confirmed.');
      if (booking.payment.status === 'failed') {
        throw new Error('The payment for this booking failed, so it can’t be confirmed. Reject it, or ask the player to pay again.');
      }
      if (hasTimePassed(booking.booking_date, booking.start_time)) {
        throw new Error('This slot has already started, so the request can no longer be confirmed.');
      }
      booking.status = 'confirmed';
      booking.history.push({ id: `e_${booking.history.length + 1}`, label: 'Confirmed by facility', at: new Date().toISOString(), tone: 'success' });
      if (appCreated.has(booking.id)) {
        notificationService.push('player', { category: 'booking', title: 'Booking confirmed', message: `${booking.facilityName} confirmed ${describeSlot(booking)}.`, actionPath: '/my-bookings' });
      }
      return mockDelay(clone(booking), 450);
    }
    return api.patch<BookingWithDetails>(`/bookings/${id}/confirm`, {});
  },

  /** Rejects a pending request or cancels a confirmed booking. Frees the slot and refunds a paid booking. */
  /** `reason`: why the venue declined or cancelled; the player sees it. */
  async cancel(id: string, cancelledBy: 'owner' | 'player' = 'owner', reason?: string): Promise<BookingWithDetails> {
    if (bookingsMock()) {
      const booking = find(id);
      if (booking.status !== 'pending' && booking.status !== 'confirmed') {
        throw new Error(`A ${booking.status} booking can’t be cancelled.`);
      }
      const now = new Date().toISOString();
      booking.status = 'cancelled';
      if (reason?.trim()) booking.cancellationReason = reason.trim();
      booking.history.push({ id: `e_${booking.history.length + 1}`, label: 'Booking cancelled', at: now, tone: 'danger' });
      if (booking.payment.status === 'paid') {
        booking.payment.status = 'refunded';
        booking.history.push({ id: `e_${booking.history.length + 1}`, label: 'Payment refunded', at: now, tone: 'neutral' });
        refundToWallet(booking);
      } else if (booking.payment.status === 'pending') {
        booking.payment.status = 'void';
      }
      booking.attendance = 'not_marked';
      slotService.releaseSlot(booking.slot_id);
      eventBus.emit('booking.cancelled', clone(booking));
      if (cancelledBy === 'owner' && appCreated.has(booking.id)) {
        notificationService.push('player', { category: 'booking', title: 'Booking cancelled', message: `${booking.facilityName} cancelled ${describeSlot(booking)}.${reason?.trim() ? ` Reason: ${reason.trim()}` : ''}${booking.payment.status === 'refunded' ? ' Your payment was refunded.' : ''}`, actionPath: '/my-bookings' });
      }
      if (cancelledBy === 'player') {
        notificationService.push('ground_owner', { category: 'booking', title: 'Booking cancelled', message: `${booking.player_name} cancelled ${describeSlot(booking)}. The slot is available again.`, actionPath: `/bookings/${booking.id}` });
      }
      return mockDelay(clone(booking), 450);
    }
    return api.patch<BookingWithDetails>(`/bookings/${id}/cancel`, reason?.trim() ? { reason: reason.trim() } : {});
  },

  /** Refunds a paid payment. In production the payment provider confirms this; the UI never assumes success. */
  async refundPayment(paymentId: string): Promise<BookingWithDetails> {
    if (bookingsMock()) {
      const booking = bookings().find((b) => b.payment.id === paymentId);
      if (!booking) throw new ApiRequestError('Payment not found. It may have been removed.', 404);
      if (booking.payment.status === 'refunded') throw new Error('This payment has already been refunded.');
      if (booking.payment.status !== 'paid') throw new Error('Only paid payments can be refunded. There is nothing to refund here.');
      if (booking.status === 'pending' || booking.status === 'confirmed') {
        throw new Error('This booking is still active. Cancel the booking first; a paid booking is refunded automatically when it is cancelled.');
      }
      booking.payment.status = 'refunded';
      booking.history.push({ id: `e_${booking.history.length + 1}`, label: 'Payment refunded', at: new Date().toISOString(), tone: 'neutral' });
      refundToWallet(booking);
      return mockDelay(clone(booking), 600);
    }
    return api.post<BookingWithDetails>(`/payments/${paymentId}/refund`, {});
  },

  /** The owner records whether the player turned up. A no-show lowers the player's reliability score (backend). */
  async markAttendance(id: string, status: 'present' | 'absent'): Promise<BookingWithDetails> {
    if (bookingsMock()) {
      const booking = find(id);
      if (booking.status !== 'confirmed' && booking.status !== 'completed') throw new Error('Attendance is recorded for confirmed bookings only.');
      if (!hasTimePassed(booking.booking_date, booking.start_time)) throw new Error('You can record attendance once the session has started.');
      if (booking.attendance !== status) {
        booking.attendance = status;
        booking.history.push({
          id: `e_${booking.history.length + 1}`,
          label: status === 'present' ? 'Marked present' : 'Marked as no-show',
          at: new Date().toISOString(),
          tone: status === 'present' ? 'success' : 'danger',
        });
      }
      return mockDelay(clone(booking), 350);
    }
    return api.put<BookingWithDetails>(`/bookings/${id}/attendance`, { status });
  },

  /**
   * The venue verifies the code the player shows and checks them in. The backend checks the code belongs to this
   * booking, that it is confirmed and inside its check-in window, and that the code hasn't been used; wrong codes
   * are limited. Only the facility's owner or staff can do this.
   */
  async checkIn(id: string, code: string): Promise<BookingWithDetails> {
    if (bookingsMock()) {
      const booking = find(id);
      const state = checkInOf(booking);
      if (state.state === 'verified') throw new ApiRequestError(`${booking.reference} was already checked in. A check-in code works only once.`, 409);
      if (booking.status === 'pending') throw new ApiRequestError(`${booking.reference} isn’t confirmed yet. Confirm it before checking the player in.`, 409);
      if (booking.status === 'cancelled') throw new ApiRequestError(`${booking.reference} was cancelled, so it can’t be checked in.`, 409);
      if (state.state === 'closed') throw new ApiRequestError(`The session for ${booking.reference} has ended, so its check-in code has expired.`, 409);
      if (state.state === 'not_open') throw new ApiRequestError(`Check-in for ${booking.reference} opens at ${pkTime(state.opensAt)}, an hour before the session.`, 409);
      if (normaliseCheckInCode(code) !== mockCode(booking.id)) throw new ApiRequestError(`That code doesn’t match ${booking.reference}. Check it with the player and try again.`, 422);
      booking.attendance = 'present';
      booking.history.push({ id: 'checked_in', label: 'Checked in with code', at: new Date().toISOString(), tone: 'success' });
      if (appCreated.has(booking.id)) {
        notificationService.push('player', { category: 'booking', title: 'Checked in', message: `${booking.facilityName} checked you in for ${describeSlot(booking)}. Enjoy your game!`, actionPath: '/my-bookings' });
      }
      return mockDelay(clone(booking), 350);
    }
    return api.post<BookingWithDetails>(`/bookings/${id}/check-in`, { token: code });
  },

  /** The owner records a cash or bank-transfer payment as received. */
  async markPaid(id: string, transactionRef?: string): Promise<BookingWithDetails> {
    if (bookingsMock()) {
      const booking = find(id);
      if (booking.status === 'cancelled') throw new Error('This booking was cancelled, so there is no payment to collect.');
      if (booking.payment.status !== 'pending') throw new Error('This booking has no payment waiting to be collected.');
      if (booking.payment.method !== 'cash' && booking.payment.method !== 'bank_transfer') {
        throw new Error('Only cash and bank-transfer payments are marked as received by the facility.');
      }
      booking.payment.status = 'paid';
      if (transactionRef?.trim()) booking.payment.transactionRef = transactionRef.trim();
      booking.history.push({ id: `e_${booking.history.length + 1}`, label: 'Payment received', at: new Date().toISOString(), tone: 'success' });
      return mockDelay(clone(booking), 400);
    }
    return api.post<BookingWithDetails>(`/bookings/${id}/mark-paid`, transactionRef?.trim() ? { reference: transactionRef.trim() } : {});
  },
};

export type { BookingStatus };

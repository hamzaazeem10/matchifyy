import { hasTimePassed } from '@/utils/slotTime';
import type {
  AttendanceState,
  BookingEvent,
  BookingPayment,
  BookingStatus,
  BookingWithDetails,
  CourtWithDetails,
  FacilityWithDetails,
  PaymentMethod,
  PaymentStatus,
  Slot,
} from '@/types';

export const PLAYER_POOL = [
  'Bilal Ahmed', 'Sana Malik', 'Danish Iqbal', 'Ayesha Raza', 'Usman Tariq', 'Fatima Noor', 'Hamza Ali',
  'Saad Ahmed', 'Zainab Farooq', 'Ali Hassan', 'Mehak Siddiqui', 'Omar Sheikh', 'Ahmed Khan', 'Fahad Ahmed',
  'Usman Malik', 'Ali Raza', 'Hira Baig', 'Daniyal Shah', 'Maryam Qureshi', 'Talha Mirza',
];
/** Stable user id for a pool name; the demo player and captain use their real demo-account ids. */
export function playerIdFor(name: string): string {
  if (name === 'Ahmed Khan') return 'usr_player_01';
  if (name === 'Usman Malik') return 'usr_captain_01';
  return `usr_player_${PLAYER_POOL.indexOf(name)}`;
}

const METHODS: PaymentMethod[] = ['card', 'wallet', 'bank_transfer', 'cash'];

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const iso = (ms: number) => new Date(ms).toISOString();
const slotMs = (date: string, time: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, min).getTime();
};

function buildBooking(slot: Slot, court: CourtWithDetails, facility: FacilityWithDetails, seq: number, forced?: 'cancelled'): BookingWithDetails {
  const h = hash(slot.id);
  const now = Date.now();
  const playerIndex = h % PLAYER_POOL.length;
  const playerName = PLAYER_POOL[playerIndex];
  const ended = hasTimePassed(slot.date, slot.end_time);

  const status: BookingStatus = forced
    ? 'cancelled'
    : ended
      ? 'completed'
      : h % 100 < 22
        ? 'pending'
        : 'confirmed';

  const createdMs = Math.min(now - 30 * 60_000, slotMs(slot.date, slot.start_time) - (6 + (h % 66)) * 3_600_000);

  const roll = hash(`${slot.id}pay`) % 100;
  let paymentStatus: PaymentStatus;
  if (status === 'completed') paymentStatus = 'paid';
  else if (status === 'confirmed') paymentStatus = roll < 80 ? 'paid' : 'pending';
  else if (status === 'pending') paymentStatus = roll < 85 ? 'pending' : 'failed';
  else paymentStatus = roll < 55 ? 'refunded' : roll < 80 ? 'failed' : 'pending';

  const method = METHODS[hash(`${slot.id}m`) % METHODS.length];
  const payment: BookingPayment = {
    id: `pay_${slot.id}`,
    method,
    status: paymentStatus,
    amount: slot.price,
    transactionRef: paymentStatus === 'pending' || method === 'cash' ? undefined : `TXN-${(100000 + (h % 900000)).toString()}`,
    createdAt: iso(createdMs + 2 * 60_000),
  };

  const history: BookingEvent[] = [{ id: 'e1', label: 'Booking requested', at: iso(createdMs), tone: 'neutral' }];
  if (paymentStatus === 'paid' || paymentStatus === 'refunded') {
    history.push({ id: 'e2', label: 'Payment received', at: iso(createdMs + 2 * 60_000), tone: 'success' });
  }
  if (paymentStatus === 'failed') {
    history.push({ id: 'e2', label: 'Payment failed', at: iso(createdMs + 2 * 60_000), tone: 'danger' });
  }
  if (status === 'confirmed' || status === 'completed') {
    history.push({ id: 'e3', label: 'Confirmed by facility', at: iso(createdMs + 20 * 60_000), tone: 'success' });
  }
  if (status === 'completed') {
    history.push({ id: 'e4', label: 'Session completed', at: iso(slotMs(slot.date, slot.end_time)), tone: 'neutral' });
  }
  if (status === 'cancelled') {
    history.push({ id: 'e5', label: 'Booking cancelled', at: iso(createdMs + 3 * 3_600_000), tone: 'danger' });
    if (paymentStatus === 'refunded') {
      history.push({ id: 'e6', label: 'Payment refunded', at: iso(createdMs + 3 * 3_600_000 + 60_000), tone: 'neutral' });
    }
  }

  const attRoll = hash(`${slot.id}att`) % 100;
  let attendance: AttendanceState = 'upcoming';
  if (status === 'completed') attendance = attRoll < 78 ? 'present' : attRoll < 90 ? 'absent' : 'not_marked';
  if (status === 'cancelled') attendance = 'not_marked';

  const phone = `03${hash(`${slot.id}p`) % 5}${hash(`${slot.id}q`) % 10} ${String(1_000_000 + (hash(`${slot.id}r`) % 9_000_000))}`;

  return {
    id: `bkg_${slot.id}`,
    reference: `BK-${10000 + seq}`,
    slot_id: slot.id,
    court_id: court.id,
    ground_id: facility.id,
    // The demo player/captain accounts own a share of the history so "My bookings" isn't empty.
    player_id: playerIdFor(playerName),
    player_name: playerName,
    status,
    total_amount: slot.price,
    created_at: iso(createdMs),
    booking_date: slot.date,
    start_time: slot.start_time,
    end_time: slot.end_time,
    facilityName: facility.name,
    courtName: court.name,
    sportName: court.sport.name,
    playerPhone: phone,
    playerEmail: `${playerName.toLowerCase().replace(/[^a-z]+/g, '.')}@gmail.com`,
    payment,
    attendance,
    history,
  };
}

/**
 * Every booked slot gets exactly one live booking (pending / confirmed / completed). A small share of
 * *available* slots also get a cancelled booking, which is how a freed slot looks after a cancellation.
 */
export function createSeedBookings(slots: Slot[], courts: CourtWithDetails[], facilities: FacilityWithDetails[]): BookingWithDetails[] {
  const courtsById = Object.fromEntries(courts.map((c) => [c.id, c]));
  const facilitiesById = Object.fromEntries(facilities.map((f) => [f.id, f]));
  const sorted = [...slots].sort((a, b) => `${a.date}${a.start_time}${a.id}`.localeCompare(`${b.date}${b.start_time}${b.id}`));

  const bookings: BookingWithDetails[] = [];
  sorted.forEach((slot) => {
    const court = courtsById[slot.court_id];
    const facility = court ? facilitiesById[court.ground_id] : undefined;
    if (!court || !facility) return;

    if (slot.status === 'booked') {
      bookings.push(buildBooking(slot, court, facility, bookings.length + 1));
    } else if (slot.status === 'available' && hash(`${slot.id}cx`) % 100 < 4) {
      bookings.push(buildBooking(slot, court, facility, bookings.length + 1, 'cancelled'));
    }
  });
  return bookings;
}

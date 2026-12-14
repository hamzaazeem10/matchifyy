import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import BookingScreen from '@/app/(app)/booking/[id]';
import type { AuthUser, Booking, BookingCheckIn, BookingLifecycle } from '@/api/types';
import { session } from '@/auth/session';
import { normaliseCode } from '@/components/bookings/CheckIn';
import { ToastProvider } from '@/components/ui/Toast';
import { formatStamp, formatTimeAt } from '@/lib/format';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { answer, callsTo, player, resetApi, sessionFor } from './support/api';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: () => true },
  Link: ({ children }: { children: ReactElement }) => children,
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: '41' }),
  useIsFocused: () => true,
}));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  const fade = { duration: () => fade, reduceMotion: () => undefined };
  return {
    __esModule: true,
    default: { View },
    FadeInDown: fade,
    FadeOutDown: fade,
    ReduceMotion: { System: 'system' },
    useReducedMotion: () => true,
    useSharedValue: (value: number) => ({ value }),
    useAnimatedStyle: () => ({}),
    withRepeat: (v: unknown) => v,
    withTiming: (v: unknown) => v,
  };
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const owner: AuthUser = { id: '3', full_name: 'Owais Owner', email: 'owais@gmail.com', role: 'ground_owner', email_verified: true };
const show = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <ToastProvider>
          <BookingScreen />
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
};

const at = '2027-01-10T12:00:00.000Z';
const lifecycle = (over: Partial<BookingLifecycle> = {}): BookingLifecycle => ({
  stage: 'awaiting_check_in', label: 'Awaiting check-in', detail: 'Show your check-in code at the venue.', final: false, exception: null,
  steps: [
    { key: 'placed', label: 'Booking placed', state: 'done', at },
    { key: 'confirmed', label: 'Booking confirmed', state: 'done', at },
    { key: 'awaiting_check_in', label: 'Awaiting check-in', state: 'current', at },
    { key: 'checked_in', label: 'Checked in', state: 'upcoming', at: null },
    { key: 'completed', label: 'Booking completed', state: 'upcoming', at: null },
  ],
  ...over,
});
const checkIn = (over: Partial<BookingCheckIn> = {}): BookingCheckIn => ({ state: 'open', opensAt: at, closesAt: '2027-01-10T14:00:00.000Z', verifiedAt: null, verifiedBy: null, ...over });
const booking = (over: Partial<Booking> = {}): Booking => ({
  id: '41', reference: 'BK-10041', status: 'confirmed', total_amount: 3000, booking_date: '2027-01-10', start_time: '18:00', end_time: '19:00', player_name: 'Ahmed Khan', playerPhone: '0300 1234567', ground_id: '5',
  facilityName: 'Arena One', courtName: 'Court A', sportName: 'Futsal', payment: { status: 'paid', method: 'wallet', amount: 3000 }, attendance: 'upcoming', lifecycle: lifecycle(), checkIn: checkIn(), ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  resetApi();
  answer('POST /auth/logout', { json: {} });
  answer('GET /ai/no-show?booking_ids=41', { json: [] });
  answer('GET /bookings/41/cancellation-preview', { json: { allowed: true, refundPercent: 100, refundAmount: 3000, reason: 'free', amount: 3000, freeUntil: null } });
});
afterEach(async () => {
  await cleanup();
  await session.signOut();
});

it('reads a typed code as the API does, and shows instants in Pakistan time', () => {
  expect(normaliseCode(' jpo4-qil8 ')).toBe('JP04Q118');
  expect(formatTimeAt(at)).toBe('5:00 PM');
  expect(formatStamp('2027-01-10T20:30:00.000Z', Date.parse('2026-12-14T10:00:00Z'))).toBe('Mon, 11 Jan, 1:30 AM');
});

describe('the player', () => {
  it('sees the code and how far the booking is', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /bookings/41', { json: booking({ checkIn: checkIn({ code: 'JP34-QH8X' }) }) });
    await show();
    expect(await screen.findByText('JP34-QH8X')).toBeTruthy();
    expect(screen.getByText(/Check-in is open/)).toBeTruthy();
    expect(screen.getByLabelText(/^Awaiting check-in, current step/)).toBeTruthy();
    expect(screen.getByLabelText('Checked in, not yet')).toBeTruthy();
    expect(screen.queryByTestId('check-in')).toBeNull();
  });

  it('is told the code comes with the confirmation', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /bookings/41', { json: booking({ status: 'pending', checkIn: checkIn({ state: 'awaiting_confirmation' }) }) });
    await show();
    expect(await screen.findByText(/appears here once the venue confirms/)).toBeTruthy();
  });

  it('sees how a booking ended, and can’t cancel after checking in', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /bookings/41', { json: booking({ checkIn: checkIn({ state: 'verified', verifiedAt: at, verifiedBy: 'Owais Owner', code: 'JP34-QH8X' }) }) });
    await show();
    expect(await screen.findByText(/by Owais Owner\. A code works only once\./)).toBeTruthy();
    expect(screen.queryByText('Cancel booking')).toBeNull();
  });

  it('sees an expired request on the tracker instead of the steps that never came', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /bookings/41', {
      json: booking({ status: 'cancelled', checkIn: checkIn({ state: 'closed' }), lifecycle: lifecycle({ stage: 'expired', final: true, steps: [{ key: 'placed', label: 'Booking placed', state: 'done', at }, { key: 'confirmed', label: 'Booking confirmed', state: 'skipped', at: null }], exception: { key: 'expired', label: 'Request expired', at, by: 'system', reason: null } }) }),
    });
    await show();
    expect(await screen.findByText('Request expired')).toBeTruthy();
    expect(screen.queryByText('Booking confirmed')).toBeNull();
  });
});

describe('the venue', () => {
  it('checks the code’s length first, then sends it and shows what the API says', async () => {
    await session.start(sessionFor(2, owner));
    answer('GET /bookings/41', { json: booking() });
    answer('POST /bookings/41/check-in', { status: 422, json: { message: 'That code doesn’t match this booking. 4 tries left.', errors: { reason: 'invalid_code', attemptsLeft: 4 } } });
    await show();
    await fireEvent.changeText(await screen.findByTestId('check-in-code'), 'jp34');
    await fireEvent.press(screen.getByTestId('check-in'));
    expect(screen.getByText(/has 8 characters/)).toBeTruthy();
    expect(callsTo('POST /bookings/41/check-in')).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId('check-in-code'), 'jp34-qh8x');
    await fireEvent.press(screen.getByTestId('check-in'));
    expect(await screen.findByText(/4 tries left/)).toBeTruthy();
    expect(callsTo('POST /bookings/41/check-in')[0]?.body).toEqual({ token: 'JP34-QH8X' });
  });

  it('is done once the code was verified, with a reminder to collect the cash', async () => {
    await session.start(sessionFor(2, owner));
    answer('GET /bookings/41', { json: booking({ attendance: 'present', payment: { status: 'pending', method: 'cash', amount: 3000 }, checkIn: checkIn({ state: 'verified', verifiedAt: at, verifiedBy: 'Owais Owner' }) }) });
    await show();
    expect(await screen.findByText(/collect PKR 3,000 in cash/)).toBeTruthy();
    expect(screen.queryByTestId('check-in')).toBeNull();
    expect(screen.queryByText('No-show')).toBeNull();
  });

  it('waits while the code is locked', async () => {
    await session.start(sessionFor(2, owner));
    answer('GET /bookings/41', { json: booking({ checkIn: checkIn({ attemptsLeft: 0, lockedUntil: at }) }) });
    await show();
    expect(await screen.findByText('Too many wrong codes. Try again after 5:00 PM.')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('check-in').props.accessibilityState?.disabled).toBe(true));
  });
});

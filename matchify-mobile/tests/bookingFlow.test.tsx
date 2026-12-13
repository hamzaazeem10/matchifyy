import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import Approvals from '@/app/(app)/(tabs)/approvals';
import Book from '@/app/(app)/book';
import BookingScreen from '@/app/(app)/booking/[id]';
import type { AuthUser, Booking } from '@/api/types';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
import { uuid } from '@/lib/ids';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { answer, callsTo, player, resetApi, sessionFor } from './support/api';

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: () => true },
  Link: ({ children }: { children: ReactElement }) => children,
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useIsFocused: () => true,
}));
// Animations: still stand-ins (the loading skeleton and the toast).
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
const admin: AuthUser = { id: '1', full_name: 'Ayesha Admin', email: 'ayesha@gmail.com', role: 'admin', email_verified: true };

const show = async (element: ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <ToastProvider>{element}</ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
};

const booking = (over: Partial<Booking> = {}): Booking => ({
  id: '41',
  reference: 'BK-10041',
  status: 'confirmed',
  total_amount: 3000,
  booking_date: '2027-01-10',
  start_time: '18:00',
  end_time: '19:00',
  player_name: 'Ahmed Khan',
  playerPhone: '0300 1234567',
  ground_id: '5',
  facilityName: 'Arena One',
  courtName: 'Court A',
  sportName: 'Futsal',
  payment: { status: 'paid', method: 'wallet', amount: 3000 },
  attendance: 'upcoming',
  ...over,
});

// Answers the destructive button of every confirmation dialog.
jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.());

beforeEach(() => {
  jest.clearAllMocks();
  resetApi();
  answer('POST /auth/logout', { json: {} });
  mockParams = {};
});
afterEach(async () => {
  await cleanup();
  await session.signOut();
});

describe('idempotency keys', () => {
  it('are version-4 UUIDs the API accepts, and differ each time', () => {
    const key = uuid();
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuid()).not.toBe(key);
  });
});

describe('booking a court', () => {
  const params = { slotId: '77', facilityName: 'Arena One', courtName: 'Court A', sportName: 'Futsal', date: '2027-01-10', start: '18:00', end: '19:00', price: '3000', autoConfirm: '1', prepay: '0', freeHours: '24' };

  it('books from the wallet with one key, and opens the new booking', async () => {
    await session.start(sessionFor(1, player));
    mockParams = params;
    answer('GET /wallet', { json: { balance: 5000, recent: [], demoMoney: true } });
    answer('POST /bookings', { status: 201, json: { booking: booking({ id: '90' }), outcome: 'confirmed' } });
    await show(<Book />);
    expect(await screen.findByText('Wallet balance: PKR 5,000')).toBeTruthy();
    fireEvent.press(screen.getByTestId('confirm-booking'));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/booking/90'));
    const sent = callsTo('POST /bookings')[0]!.body;
    expect(sent).toMatchObject({ slot_id: '77', payment_method: 'wallet' });
    expect(sent.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('won’t book from a wallet that is short, and offers paying at the venue', async () => {
    await session.start(sessionFor(1, player));
    mockParams = params;
    answer('GET /wallet', { json: { balance: 1000, recent: [] } });
    answer('POST /bookings', { status: 201, json: { booking: booking({ id: '91', status: 'pending' }), outcome: 'awaiting_owner' } });
    await show(<Book />);
    expect(await screen.findByText(/isn’t enough for this booking/)).toBeTruthy();
    fireEvent.press(screen.getByText('At the venue'));
    expect(await screen.findByText('Pay in cash when you arrive.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('confirm-booking'));
    await waitFor(() => expect(callsTo('POST /bookings')[0]!.body.payment_method).toBe('cash'));
  });

  it('hides paying at the venue when the venue wants payment up front, and shows a taken slot', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { ...params, prepay: '1' };
    answer('GET /wallet', { json: { balance: 5000, recent: [] } });
    answer('POST /bookings', { status: 409, json: { message: 'Sorry, that slot was just booked by someone else. Please choose another time.' } });
    await show(<Book />);
    expect(screen.queryByText('At the venue')).toBeNull();
    fireEvent.press(screen.getByTestId('confirm-booking'));
    expect(await screen.findByText(/just booked by someone else/)).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('a player’s booking', () => {
  it('shows the refund the policy gives and cancels', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: booking() });
    answer('GET /bookings/41/cancellation-preview', { json: { allowed: true, refundPercent: 50, refundAmount: 1500, reason: 'partial', amount: 3000, freeUntil: null } });
    answer('PATCH /bookings/41/cancel', { json: booking({ status: 'cancelled' }) });
    await show(<BookingScreen />);
    expect(await screen.findByText(/You get PKR 1,500 \(50%\) back/)).toBeTruthy();
    fireEvent.press(screen.getByText('Cancel booking'));
    await waitFor(() => expect(callsTo('PATCH /bookings/41/cancel')).toHaveLength(1));
  });

  it('says so when free cancellation has ended, with no cancel button', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: booking() });
    answer('GET /bookings/41/cancellation-preview', { json: { allowed: false, refundPercent: 0, refundAmount: 0, reason: 'cutoff_passed', amount: 3000, freeUntil: null } });
    await show(<BookingScreen />);
    expect(await screen.findByText(/Free cancellation has ended/)).toBeTruthy();
    expect(screen.queryByText('Cancel booking')).toBeNull();
  });
});

describe('the venue’s side of a booking', () => {
  it('confirms a request and records cash', async () => {
    await session.start(sessionFor(2, owner));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: booking({ status: 'pending', payment: { status: 'pending', method: 'cash', amount: 3000 } }) });
    answer('PATCH /bookings/41/confirm', { json: booking() });
    answer('POST /bookings/41/mark-paid', { json: booking() });
    await show(<BookingScreen />);
    fireEvent.press(await screen.findByText('Confirm booking'));
    await waitFor(() => expect(callsTo('PATCH /bookings/41/confirm')).toHaveLength(1));
    fireEvent.press(screen.getByText('Cash received'));
    await waitFor(() => expect(callsTo('POST /bookings/41/mark-paid')).toHaveLength(1));
    expect(screen.getByText('Decline request')).toBeTruthy();
  });

  it('marks a no-show once the session has started', async () => {
    await session.start(sessionFor(2, owner));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: booking({ status: 'completed', attendance: 'not_marked' }) });
    answer('PUT /bookings/41/attendance', { json: booking({ status: 'completed', attendance: 'absent' }) });
    await show(<BookingScreen />);
    fireEvent.press(await screen.findByText('No-show'));
    await waitFor(() => expect(callsTo('PUT /bookings/41/attendance')[0]!.body).toEqual({ status: 'absent' }));
    expect(screen.queryByText('Cancel booking')).toBeNull(); // a finished booking can't be cancelled
  });
});

describe('admin approvals', () => {
  it('approves, and rejects only with a reason', async () => {
    await session.start(sessionFor(3, admin));
    const pending = { id: '12', name: 'New Arena', ownerName: 'Owais Owner', city: 'F-7, Islamabad', approval: 'pending', submittedAt: new Date().toISOString(), courtsCount: 2 };
    answer('GET /admin/facilities?approval=pending&page=1&pageSize=20', { json: { data: [pending, { ...pending, id: '13', name: 'Second Arena' }], page: 1, pageSize: 50, total: 2, totalPages: 1, pendingCount: 2 } });
    answer('PATCH /admin/facilities/12/review', { json: { ...pending, approval: 'approved' } });
    answer('PATCH /admin/facilities/13/review', { json: { ...pending, id: '13', approval: 'rejected' } });
    await show(<Approvals />);
    expect(await screen.findByText('New Arena')).toBeTruthy();
    fireEvent.press(screen.getAllByText('Approve')[0]!);
    await waitFor(() => expect(callsTo('PATCH /admin/facilities/12/review')[0]!.body).toEqual({ decision: 'approved' }));

    fireEvent.press(screen.getAllByText('Reject')[1]!);
    fireEvent.changeText(await screen.findByLabelText('Why not? The owner is sent this.'), 'Too short');
    fireEvent.press(screen.getAllByText('Reject')[1]!);
    expect(callsTo('PATCH /admin/facilities/13/review')).toHaveLength(0);
    fireEvent.changeText(screen.getByLabelText('Why not? The owner is sent this.'), 'The photos don’t show the courts.');
    await waitFor(() => expect(screen.getByDisplayValue('The photos don’t show the courts.')).toBeTruthy());
    fireEvent.press(screen.getAllByText('Reject')[1]!);
    await waitFor(() => expect(callsTo('PATCH /admin/facilities/13/review')[0]!.body).toEqual({ decision: 'rejected', reason: 'The photos don’t show the courts.' }));
  });
});

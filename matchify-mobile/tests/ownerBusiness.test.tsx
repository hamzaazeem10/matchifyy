import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import Schedule from '@/app/(app)/(tabs)/schedule';
import Payments from '@/app/(app)/payments';
import PricingScreen from '@/app/(app)/pricing';
import StaffScreen from '@/app/(app)/staff';
import PolicyScreen from '@/app/(app)/venue/policy';
import type { OwnCourt, OwnFacility, OwnSlot } from '@/api/owner';
import type { OwnerPayment } from '@/api/ownerBusiness';
import type { AuthUser } from '@/api/types';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
import { pkDate } from '@/lib/format';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { answer, callsTo, resetApi, sessionFor } from './support/api';

// These screens load several things at once; slow CI machines need more than the default second.
configure({ asyncUtilTimeout: 5000 });

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: () => true },
  Link: ({ children }: { children: ReactElement }) => children,
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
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
const SPORTS = [
  { id: 'sport_futsal', name: 'Futsal' },
  { id: 'sport_padel', name: 'Padel' },
];

const facility = (over: Partial<OwnFacility> = {}): OwnFacility => ({
  id: '5',
  name: 'Arena One',
  description: '',
  address: 'Street 4',
  city: 'F-7, Islamabad',
  phone: '0300 1234567',
  email: 'arena@gmail.com',
  status: 'active',
  approvalStatus: 'approved',
  sports: [SPORTS[0]!],
  amenities: ['Parking'],
  courtsCount: 1,
  rating: 4.5,
  reviewsCount: 2,
  todaysBookingsCount: 0,
  startingPricePerHour: 3000,
  ...over,
});
const court = (over: Partial<OwnCourt> = {}): OwnCourt => ({
  id: '21',
  ground_id: '5',
  sport_id: 'sport_futsal',
  name: 'Court A',
  surface_type: 'Artificial turf',
  is_indoor: false,
  description: '',
  capacity: 10,
  status: 'active',
  base_price_per_hour: 3000,
  sport: SPORTS[0]!,
  todaysBookingsCount: 0,
  totalSlotsToday: 4,
  ...over,
});
const slot = (over: Partial<OwnSlot> = {}): OwnSlot => ({ id: '301', court_id: '21', date: pkDate(0), start_time: '18:00', end_time: '19:00', price: 3000, status: 'available', ...over });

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

// Answers the destructive button of every confirmation dialog.
jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.());

const staff: AuthUser = { id: '4', full_name: 'Sana Staff', email: 'sana@gmail.com', role: 'facility_staff', email_verified: true };

beforeEach(async () => {
  jest.clearAllMocks();
  resetApi();
  answer('POST /auth/logout', { json: {} });
  mockParams = {};
});
afterEach(async () => {
  await cleanup();
  await session.signOut();
});

const today = pkDate(0);
const dayBookings = (over: object = {}) => ({
  data: [
    {
      id: '41', reference: 'BK-10041', status: 'confirmed', total_amount: 3000, booking_date: today, start_time: '19:00', end_time: '20:00',
      player_name: 'Ahmed Khan', playerPhone: '0300 1234567', ground_id: '5', facilityName: 'Arena One', courtName: 'Court A', sportName: 'Futsal',
      payment: { status: 'paid', method: 'wallet', amount: 3000 }, slot_id: '302', court_id: '21', ...over,
    },
  ],
  page: 1, pageSize: 200, total: 1, totalPages: 1,
});
const bookingsUrl = `GET /bookings?from=${today}&to=${today}&status=all&sort=date_asc&page_size=200`;

describe('day schedule', () => {
  const setUp = () => {
    answer('GET /courts', { json: [court()] });
    answer(`GET /slots?date=${today}`, { json: [slot(), slot({ id: '302', start_time: '19:00', end_time: '20:00', status: 'booked' })] });
    answer(bookingsUrl, { json: dayBookings() });
  };

  it('shows the owner each court’s day: who booked, and free slots with their price', async () => {
    await session.start(sessionFor(1, owner));
    setUp();
    await show(<Schedule />);
    expect(await screen.findByText('Ahmed Khan')).toBeTruthy();
    expect(screen.getByText('Free · PKR 3,000')).toBeTruthy();
    expect(screen.getByText(/1\/2 booked/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('7:00 PM – 8:00 PM, Ahmed Khan'));
    expect(router.push).toHaveBeenCalledWith('/booking/41');
  });

  it('shows staff the same day without any money figures', async () => {
    await session.start(sessionFor(1, staff));
    setUp();
    await show(<Schedule />);
    expect(await screen.findByText('Ahmed Khan')).toBeTruthy();
    expect(screen.queryByText(/PKR/)).toBeNull();
  });
});

const payment = (over: Partial<OwnerPayment> = {}): OwnerPayment => ({
  id: '81', bookingId: '41', bookingReference: 'BK-10041', bookingStatus: 'cancelled', bookingDate: today, startTime: '18:00', endTime: '19:00',
  playerName: 'Ahmed Khan', facilityName: 'Arena One', courtName: 'Court A', amount: 3000, method: 'wallet', status: 'paid', createdAt: new Date().toISOString(), ...over,
});

describe('payments', () => {
  it('shows revenue, and offers a refund only for a paid booking that is over', async () => {
    await session.start(sessionFor(1, owner));
    answer('GET /payments/summary', { json: { revenueToday: 3000, revenueWeek: 9000, revenueMonth: 27000, pendingAmount: 1500, pendingCount: 1, refundedAmount: 0, refundedCount: 0 } });
    answer('GET /payments?status=all&page=1&page_size=20', {
      json: {
        data: [payment(), payment({ id: '82', playerName: 'Bilal Ahmed', bookingStatus: 'confirmed' }), payment({ id: '83', playerName: 'Sara Ali', status: 'pending', method: 'cash' })],
        page: 1, pageSize: 20, total: 3, totalPages: 1, counts: { all: 3, paid: 2, pending: 1, refunded: 0 },
      },
    });
    answer('POST /payments/81/refund', { json: payment({ status: 'refunded' }) });
    await show(<Payments />);
    expect(await screen.findByText('PKR 27,000')).toBeTruthy();
    expect(screen.getByTestId('refund-81')).toBeTruthy();
    expect(screen.queryByTestId('refund-82')).toBeNull(); // live booking: cancel it instead
    expect(screen.queryByTestId('refund-83')).toBeNull(); // nothing paid yet
    await fireEvent.press(screen.getByTestId('refund-81'));
    await waitFor(() => expect(callsTo('POST /payments/81/refund')).toHaveLength(1));
  });
});

describe('pricing rules', () => {
  const setUp = (rules: unknown[] = []) => {
    mockParams = { facilityId: '5' };
    answer('GET /grounds/5', { json: facility() });
    answer('GET /courts', { json: [court()] });
    answer('GET /pricing/rules?facility_id=5', { json: rules });
  };

  it('adds a weekday evening peak rule for the whole venue', async () => {
    await session.start(sessionFor(1, owner));
    setUp();
    answer('POST /pricing/rules', { status: 201, json: {} });
    await show(<PricingScreen />);
    await fireEvent.press(await screen.findByTestId('add-rule'));
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Evening peak');
    await fireEvent.press(screen.getByText('Weekdays'));
    await fireEvent.changeText(screen.getByLabelText('From'), '18');
    await fireEvent.changeText(screen.getByLabelText('Until'), '2300');
    await fireEvent.changeText(screen.getByLabelText('Change (%)'), '0');
    await fireEvent.press(screen.getByTestId('save-rule'));
    expect(await screen.findByText('Use a change other than 0%.')).toBeTruthy();
    expect(callsTo('POST /pricing/rules')).toHaveLength(0);
    await fireEvent.changeText(screen.getByLabelText('Change (%)'), '20');
    await fireEvent.press(screen.getByTestId('save-rule'));
    await waitFor(() => expect(callsTo('POST /pricing/rules')).toHaveLength(1));
    expect(callsTo('POST /pricing/rules')[0]!.body).toEqual({
      name: 'Evening peak', courtId: null, days: [1, 2, 3, 4, 5], startTime: '18:00', endTime: '23:00', adjustType: 'percent', adjustValue: 20, facilityId: '5', active: true,
    });
  });

  it('re-prices open slots, and turns a rule off', async () => {
    await session.start(sessionFor(1, owner));
    const rule = { id: '9', facilityId: '5', facilityName: 'Arena One', name: 'Evening peak', days: [1, 2, 3, 4, 5], startTime: '18:00', endTime: '23:00', adjustType: 'percent', adjustValue: 20, active: true, openSlots: 12 };
    setUp([rule]);
    answer('POST /pricing/apply', { json: { updated: 12 } });
    answer('PATCH /pricing/rules/9/status', { json: { ...rule, active: false } });
    await show(<PricingScreen />);
    expect(await screen.findByText('Weekdays, 6:00 PM – 11:00 PM · Whole venue')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('apply-rules'));
    await waitFor(() => expect(callsTo('POST /pricing/apply')[0]!.body).toEqual({ facilityId: '5' }));
    expect(await screen.findByText('12 open slots were re-priced.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Turn off'));
    await waitFor(() => expect(callsTo('PATCH /pricing/rules/9/status')[0]!.body).toEqual({ active: false }));
  });
});

describe('staff', () => {
  it('invites front-desk staff to a venue and removes them', async () => {
    await session.start(sessionFor(1, owner));
    const member = { id: '50', fullName: 'Sana Staff', email: 'sana@gmail.com', facilities: [{ id: '5', name: 'Arena One' }], status: 'invited' };
    answer('GET /grounds', { json: [facility()] });
    answer('GET /staff', { json: [member] });
    answer('POST /staff', { status: 201, json: { ...member, id: '51', fullName: 'Zain Desk', email: 'zain@gmail.com' } });
    answer('DELETE /staff/50', { json: { success: true } });
    await show(<StaffScreen />);
    await fireEvent.press(await screen.findByTestId('add-staff'));
    await fireEvent.changeText(screen.getByLabelText('Full name'), 'Zain Desk');
    await fireEvent.changeText(screen.getByLabelText('Work email'), 'zain@gmail.com');
    await fireEvent.changeText(screen.getByLabelText('Mobile number'), '0300 7654321');
    await fireEvent.press(screen.getByTestId('save-staff'));
    await waitFor(() => expect(callsTo('POST /staff')).toHaveLength(1));
    expect(callsTo('POST /staff')[0]!.body).toEqual({ fullName: 'Zain Desk', email: 'zain@gmail.com', phone: '0300 7654321', facilityIds: ['5'] });
    await fireEvent.press(screen.getByText('Remove'));
    await waitFor(() => expect(callsTo('DELETE /staff/50')).toHaveLength(1));
  });
});

describe('cancellation policy', () => {
  it('refuses a tier inside the free window before sending, then saves a valid policy', async () => {
    await session.start(sessionFor(1, owner));
    mockParams = { id: '5' };
    answer('GET /grounds/5/cancellation-policy', { json: { policy: { freeHours: 24, tiers: [] }, custom: false, editable: true } });
    answer('PUT /grounds/5/cancellation-policy', { json: { policy: { freeHours: 24, tiers: [{ hoursBefore: 6, refundPercent: 50 }] }, custom: true, editable: true } });
    await show(<PolicyScreen />);
    await fireEvent.press(await screen.findByTestId('add-tier'));
    await fireEvent.changeText(screen.getByLabelText('Tier 1: until (hours before)'), '30');
    await fireEvent.changeText(screen.getByLabelText('Refund (%)'), '50');
    await fireEvent.press(screen.getByTestId('save-policy'));
    expect(await screen.findByText('Tier 1 must start after the free-cancellation window ends.')).toBeTruthy();
    expect(callsTo('PUT /grounds/5/cancellation-policy')).toHaveLength(0);
    await fireEvent.changeText(screen.getByLabelText('Tier 1: until (hours before)'), '6');
    expect(screen.getByText(/Full refund until 24 hours before the start. 50% back until 6 hours before/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('save-policy'));
    await waitFor(() => expect(callsTo('PUT /grounds/5/cancellation-policy')[0]!.body).toEqual({ freeHours: 24, tiers: [{ hoursBefore: 6, refundPercent: 50 }] }));
  });

  it('says so when custom policies aren’t available on this database', async () => {
    await session.start(sessionFor(1, owner));
    mockParams = { id: '5' };
    answer('GET /grounds/5/cancellation-policy', { json: { policy: { freeHours: 24, tiers: [] }, custom: false, editable: false } });
    await show(<PolicyScreen />);
    expect(await screen.findByText(/Custom policies need a database update/)).toBeTruthy();
    expect(screen.queryByTestId('save-policy')).toBeNull();
  });
});

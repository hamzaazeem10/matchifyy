import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import Book from '@/app/(app)/book';
import ForYou from '@/app/(app)/for-you';
import Insights from '@/app/(app)/insights';
import BookingScreen from '@/app/(app)/booking/[id]';
import type { AuthUser, Booking } from '@/api/types';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { pkDate } from '@/lib/format';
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



const suggestion = { slotId: '90', facilityId: '5', facilityName: 'Arena Two', area: 'F-7', courtId: '3', courtName: 'Court B', sport: { id: 'sport_futsal', name: 'Futsal' }, date: '2027-01-11', startTime: '19:00', endTime: '20:00', price: 2800, reasons: ['Your usual evening time'] };
const facility = { id: '5', name: 'Arena Two', address: 'Road', area: 'F-7', region: 'Islamabad', rating: 4.5, reviewsCount: 12, sports: [{ id: 'sport_futsal', name: 'Futsal' }], courtsCount: 2, startingPricePerHour: 2500, openSlotsToday: 3 };
const bookParams = { slotId: '77', facilityName: 'Arena One', courtName: 'Court A', sportName: 'Futsal', date: '2027-01-10', start: '18:00', end: '19:00', price: '3000', autoConfirm: '1', prepay: '0', freeHours: '24' };

describe('For you', () => {
  it('shows suggested free times and venues, with the reasons', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /ai/slot-suggestions', { json: { suggestions: [suggestion], hasRoutine: true } });
    answer('GET /ai/recommendations', { json: [{ facility, reasons: ['Players like you rate it highly'], score: 0.9 }] });
    await show(<ForYou />);
    expect(await screen.findByText(/close to when and where you usually play/)).toBeTruthy();
    expect(screen.getAllByText('Arena Two').length).toBe(2);
    expect(screen.getByText('Your usual evening time')).toBeTruthy();
    expect(screen.getByText(/Why: Players like you rate it highly/)).toBeTruthy();
  });
});

describe('booking with AI help', () => {
  it('warns about a heavy week, and offers similar times when the slot was just taken', async () => {
    await session.start(sessionFor(1, player));
    mockParams = bookParams;
    answer('GET /wallet', { json: { balance: 5000, recent: [] } });
    answer('GET /ai/injury-risk?slot_id=77', { json: { score: 0.7, level: 'High', signals: [], week: { sessions: 6, hours: 7, sports: ['Futsal'] }, advice: 'Take a rest day before this one.' } });
    answer('POST /bookings', { status: 409, json: { message: 'Sorry, that slot was just booked by someone else. Please choose another time.' } });
    answer('GET /ai/alternatives?slot_id=77', { json: [suggestion] });
    await show(<Book />);
    expect(await screen.findByText(/Take a rest day before this one\. This week: 6 sessions, 7 hours\./)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('confirm-booking'));
    expect(await screen.findByText('Similar free times')).toBeTruthy();
    expect(screen.getByText('Arena Two')).toBeTruthy();
    expect(callsTo('GET /ai/alternatives?slot_id=77')).toHaveLength(1);
  });

  it('asks the player to accept a critical load before booking', async () => {
    await session.start(sessionFor(1, player));
    mockParams = bookParams;
    answer('GET /wallet', { json: { balance: 5000, recent: [] } });
    answer('GET /ai/injury-risk?slot_id=77', { json: { score: 0.95, level: 'Critical', signals: [{ key: 'streak', text: '6 days in a row', weight: 1 }], week: { sessions: 9, hours: 12, sports: ['Futsal'] }, advice: 'Rest for two days.' } });
    await show(<Book />);
    expect(await screen.findByText(/Critical training load/)).toBeTruthy();
    expect(screen.getByText(/6 days in a row\. General guidance, not medical advice/)).toBeTruthy();
    expect(screen.getByTestId('confirm-booking').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId('accept-risk'));
    expect(screen.getByTestId('confirm-booking').props.accessibilityState.disabled).toBe(false);
  });

  it('says nothing when the week is light', async () => {
    await session.start(sessionFor(1, player));
    mockParams = bookParams;
    answer('GET /wallet', { json: { balance: 5000, recent: [] } });
    answer('GET /ai/injury-risk?slot_id=77', { json: { score: 0.1, level: 'Low', signals: [], week: { sessions: 1, hours: 1, sports: [] }, advice: null } });
    await show(<Book />);
    await waitFor(() => expect(callsTo('GET /ai/injury-risk?slot_id=77')).toHaveLength(1));
    expect(screen.queryByText(/This week:/)).toBeNull();
  });
});

describe('the venue’s AI hints', () => {
  it('shows the no-show risk of an upcoming booking', async () => {
    await session.start(sessionFor(2, owner));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: booking({ status: 'confirmed', attendance: 'upcoming' }) });
    answer('GET /ai/no-show?booking_ids=41', { json: [{ bookingId: '41', probability: 0.62, level: 'High', reasons: ['Missed 2 of the last 5 sessions'], source: 'model' }] });
    await show(<BookingScreen />);
    expect(await screen.findByText(/No-show risk: High \(62%\)\. Missed 2 of the last 5 sessions/)).toBeTruthy();
  });

  it('forecasts the week ahead for the owner’s venue', async () => {
    await session.start(sessionFor(2, owner));
    answer('GET /grounds', { json: [{ id: '5', name: 'Arena One' }] });
    answer(`GET /analytics?from=${pkDate(-29)}&to=${pkDate()}`, { status: 500, json: { message: 'x' } });
    answer('GET /ai/revenue/forecast?ground_id=5&days=7', {
      json: { facilityId: '5', source: 'rules', days: [{ date: pkDate(1), confirmed: 3000, expected: 6000, low: 4000, high: 8000, openSlots: 4, bookedSlots: 1 }], total: { confirmed: 3000, expected: 6000, low: 4000, high: 8000 }, typicalPerDay: 5000, limitations: [] },
    });
    answer('GET /ai/demand/insights?ground_id=5', {
      json: { facilityId: '5', sufficiency: { level: 'good', pastSlots: 200, daysOfHistory: 60, note: 'Based on 60 days of bookings.' }, overallFillRate: 0.5, busiest: [{ dow: 5, hour: 19, label: 'Fri 7 PM', offered: 8, booked: 7, fillRate: 0.875 }], underused: [], limitations: [] },
    });
    await show(<Insights />);
    expect(await screen.findByText('Next 7 days · Arena One')).toBeTruthy();
    expect(screen.getByText(/Likely between PKR 4,000 and PKR 8,000/)).toBeTruthy();
    expect(screen.getByText(/Busiest: Fri 7 PM \(88%\)/)).toBeTruthy();
  });
});

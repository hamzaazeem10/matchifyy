import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import Venues from '@/app/(app)/(tabs)/venues';
import CourtFormScreen from '@/app/(app)/court/form';
import SlotsScreen from '@/app/(app)/slots';
import VenueScreen from '@/app/(app)/venue/[id]';
import FacilityFormScreen from '@/app/(app)/venue/form';
import type { OwnCourt, OwnFacility, OwnSlot } from '@/api/owner';
import type { AuthUser } from '@/api/types';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
import { pkDate } from '@/lib/format';
import { addDays, bulkCount, normaliseTime } from '@/lib/venueValidation';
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

beforeEach(async () => {
  jest.clearAllMocks();
  resetApi();
  answer('POST /auth/logout', { json: {} });
  mockParams = {};
  await session.start(sessionFor(1, owner));
});
afterEach(async () => {
  await cleanup();
  await session.signOut();
});

describe('helpers', () => {
  it('reads times the way people type them on a number pad', () => {
    expect(normaliseTime('7:5')).toBe('07:05');
    expect(normaliseTime('1830')).toBe('18:30');
    expect(normaliseTime('9')).toBe('09:00');
    expect(normaliseTime('soon')).toBe('soon');
  });
  it('counts bulk slots and adds days across month ends', () => {
    expect(bulkCount('08:00', '12:00', 60, 7)).toBe(28);
    expect(bulkCount('08:00', '08:30', 60, 7)).toBe(0);
    expect(addDays('2027-01-30', 6)).toBe('2027-02-05');
  });
});

describe('venues list', () => {
  it('shows the owner’s facilities with their approval state', async () => {
    answer('GET /grounds', { json: [facility(), facility({ id: '6', name: 'Night Courts', approvalStatus: 'pending', courtsCount: 0 })] });
    await show(<Venues />);
    expect(await screen.findByText('Arena One')).toBeTruthy();
    expect(screen.getByText('Waiting for approval')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Arena One, Approved'));
    expect(router.push).toHaveBeenCalledWith('/venue/5');
  });
});

describe('facility form', () => {
  it('checks the form on the phone before anything is sent', async () => {
    answer('GET /sports', { json: SPORTS });
    await show(<FacilityFormScreen />);
    await fireEvent.press(await screen.findByTestId('save-facility'));
    expect(await screen.findByText('Name must be at least 3 characters.')).toBeTruthy();
    expect(screen.getByText('Select at least one sport offered.')).toBeTruthy();
    expect(callsTo('POST /grounds')).toHaveLength(0);
  });

  it('sends a new facility for approval with exactly the fields the API accepts', async () => {
    answer('GET /sports', { json: SPORTS });
    answer('POST /grounds', { status: 201, json: facility({ id: '9', approvalStatus: 'pending' }) });
    await show(<FacilityFormScreen />);
    await fireEvent.changeText(await screen.findByLabelText('Facility name'), 'Arena One');
    await fireEvent.changeText(screen.getByLabelText('Address'), 'Street 4');
    await fireEvent.changeText(screen.getByLabelText('City or area'), 'F-7, Islamabad');
    await fireEvent.changeText(screen.getByLabelText('Phone'), '0300 1234567');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'Arena@Gmail.com');
    await fireEvent.press(screen.getByText('Futsal'));
    await fireEvent.press(screen.getByText('Some courts'));
    await fireEvent.press(screen.getByText('Parking available'));
    await fireEvent.changeText(screen.getByLabelText('Parking spaces (optional)'), '25');
    await fireEvent.press(screen.getByTestId('add-equipment'));
    await fireEvent.changeText(screen.getByLabelText('Item 1'), 'Footballs');
    await fireEvent.press(screen.getByTestId('save-facility'));
    expect(await screen.findByText('Quantities are whole numbers from 1 to 1,000.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('How many of item 1'), '6');
    await fireEvent.press(screen.getByText('Showers'));
    await fireEvent.press(screen.getByTestId('save-facility'));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/venue/9'));
    expect(callsTo('POST /grounds')[0]!.body).toEqual({
      name: 'Arena One',
      description: '',
      address: 'Street 4',
      city: 'F-7, Islamabad',
      phone: '0300 1234567',
      email: 'arena@gmail.com',
      latitude: null,
      longitude: null,
      sportIds: ['sport_futsal'],
      amenities: ['Showers'],
      lighting: 'partial',
      parkingAvailable: true,
      parkingSpaces: 25,
      equipment: [{ name: 'Footballs', quantity: 6 }],
      status: 'active',
    });
  });

  it('wants both map coordinates or neither', async () => {
    answer('GET /sports', { json: SPORTS });
    answer('GET /grounds/5', { json: facility() });
    mockParams = { id: '5' };
    await show(<FacilityFormScreen />);
    await fireEvent.changeText(await screen.findByLabelText('Latitude (optional)'), '33.7');
    await fireEvent.press(screen.getByTestId('save-facility'));
    expect(await screen.findByText('Enter both latitude and longitude, or neither.')).toBeTruthy();
    expect(callsTo('PUT /grounds/5')).toHaveLength(0);
  });

  it('a rejected facility is fixed and sent for review again', async () => {
    answer('GET /sports', { json: SPORTS });
    answer('GET /grounds/5', { json: facility({ approvalStatus: 'rejected' }) });
    answer('PUT /grounds/5', { json: facility({ approvalStatus: 'pending' }) });
    mockParams = { id: '5' };
    await show(<FacilityFormScreen />);
    expect(await screen.findByText(/sends this facility to the admins for review again/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('save-facility'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(callsTo('PUT /grounds/5')[0]!.body).toMatchObject({ name: 'Arena One', parkingAvailable: true, lighting: 'none', status: 'active' });
  });
});

describe('a facility', () => {
  it('lists only that facility’s courts and closes it after confirming', async () => {
    mockParams = { id: '5' };
    answer('GET /grounds/5', { json: facility() });
    answer('GET /courts', { json: [court(), court({ id: '99', ground_id: '7', name: 'Someone else’s court' })] });
    answer('PATCH /grounds/5/status', { json: facility({ status: 'temporarily_closed' }) });
    await show(<VenueScreen />);
    expect(await screen.findByText('Court A')).toBeTruthy();
    expect(screen.queryByText('Someone else’s court')).toBeNull();
    await fireEvent.press(screen.getByText('Temporarily closed'));
    await waitFor(() => expect(callsTo('PATCH /grounds/5/status')[0]!.body).toEqual({ status: 'temporarily_closed' }));
  });

  it('shows the API’s refusal when bookings would be stranded', async () => {
    mockParams = { id: '5' };
    answer('GET /grounds/5', { json: facility() });
    answer('GET /courts', { json: [court()] });
    answer('PATCH /grounds/5/status', { status: 409, json: { message: 'There is 1 upcoming booking here, so it can’t be made inactive yet.' } });
    await show(<VenueScreen />);
    await fireEvent.press(await screen.findByText('Inactive'));
    expect(await screen.findByText(/1 upcoming booking here/)).toBeTruthy();
  });
});

describe('court form', () => {
  it('adds a court and puts the server’s problem on its field', async () => {
    mockParams = { facilityId: '5' };
    answer('GET /grounds/5', { json: facility() });
    answer('GET /courts', { json: [] });
    let tries = 0;
    answer('POST /courts', () =>
      ++tries === 1 ? { status: 400, json: { message: 'Check the form.', errors: { capacity: 'A Futsal court holds at most 14 players.' } } } : { status: 201, json: court() },
    );
    await show(<CourtFormScreen />);
    await fireEvent.changeText(await screen.findByLabelText('Court name'), 'Court A');
    await fireEvent.changeText(screen.getByLabelText('Surface'), 'Artificial turf');
    await fireEvent.press(screen.getByText('Outdoor'));
    await fireEvent.changeText(screen.getByLabelText('Players'), '40');
    await fireEvent.changeText(screen.getByLabelText('Price per hour (PKR)'), '3000');
    await fireEvent.press(screen.getByTestId('save-court'));
    expect(await screen.findByText('A Futsal court holds at most 14 players.')).toBeTruthy();
    expect(callsTo('POST /courts')[0]!.body).toEqual({
      facilityId: '5',
      name: 'Court A',
      sportId: 'sport_futsal',
      courtType: 'Artificial turf',
      isIndoor: 'outdoor',
      capacity: 40,
      pricePerHour: 3000,
      description: '',
      status: 'active',
    });
    await fireEvent.changeText(screen.getByLabelText('Players'), '10');
    await fireEvent.press(screen.getByTestId('save-court'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
  });

  it('won’t open another facility’s court', async () => {
    mockParams = { facilityId: '5', id: '99' };
    answer('GET /grounds/5', { json: facility() });
    answer('GET /courts', { json: [court({ id: '99', ground_id: '7' })] });
    await show(<CourtFormScreen />);
    expect(await screen.findByText('Court not found')).toBeTruthy();
  });
});

describe('slots', () => {
  const today = pkDate(0);

  it('lists the court’s slots for the day; free ones can be blocked, booked ones can’t be touched', async () => {
    mockParams = { facilityId: '5' };
    answer('GET /courts', { json: [court()] });
    answer(`GET /slots?date=${today}`, { json: [slot({ id: '302', start_time: '19:00', end_time: '20:00', status: 'booked' }), slot(), slot({ id: '400', court_id: '88' })] });
    answer('PATCH /slots/301/status', { json: slot({ status: 'blocked' }) });
    await show(<SlotsScreen />);
    expect(await screen.findByText('Booked slots are managed from Bookings.')).toBeTruthy();
    expect(screen.getAllByText('Block')).toHaveLength(1); // the other court's slot isn't listed
    await fireEvent.press(screen.getByText('Block'));
    await waitFor(() => expect(callsTo('PATCH /slots/301/status')[0]!.body).toEqual({ status: 'blocked' }));
  });

  it('creates a week of hourly slots in one request', async () => {
    mockParams = { facilityId: '5' };
    answer('GET /courts', { json: [court()] });
    answer(`GET /slots?date=${today}`, { json: [] });
    answer('POST /slots/bulk', { status: 201, json: { created: 100, skipped: 5 } });
    await show(<SlotsScreen />);
    await fireEvent.press(await screen.findByTestId('add-many'));
    expect(screen.getByText('Create up to 105 slots')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('save-bulk'));
    await waitFor(() => expect(callsTo('POST /slots/bulk')).toHaveLength(1));
    expect(callsTo('POST /slots/bulk')[0]!.body).toEqual({
      court_id: '21',
      start_date: today,
      end_date: addDays(today, 6),
      start_time: '08:00',
      end_time: '23:00',
      duration_minutes: 60,
      price: 3000,
    });
    expect(await screen.findByText(/100 slots created, 5 skipped/)).toBeTruthy();
  });

  it('refuses a slot length the server doesn’t allow, before sending', async () => {
    mockParams = { facilityId: '5' };
    answer('GET /courts', { json: [court()] });
    answer(`GET /slots?date=${today}`, { json: [] });
    await show(<SlotsScreen />);
    await fireEvent.press(await screen.findByTestId('add-one'));
    await fireEvent.changeText(screen.getByLabelText('Start'), '18:00');
    await fireEvent.changeText(screen.getByLabelText('End'), '18:50');
    await fireEvent.press(screen.getByTestId('save-slot'));
    expect(await screen.findByText(/A slot must last one of/)).toBeTruthy();
    expect(callsTo('POST /slots')).toHaveLength(0);
  });

  it('says why a court under maintenance takes no new slots', async () => {
    mockParams = { facilityId: '5' };
    answer('GET /courts', { json: [court({ status: 'maintenance' })] });
    answer(`GET /slots?date=${today}`, { json: [] });
    await show(<SlotsScreen />);
    expect(await screen.findByText(/isn’t active, so new slots can’t be made/)).toBeTruthy();
    expect(screen.queryByTestId('add-many')).toBeNull();
  });
});

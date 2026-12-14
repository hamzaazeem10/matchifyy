import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { Alert, Linking } from 'react-native';
import Discover from '@/app/(app)/(tabs)/discover';
import MapScreen from '@/app/(app)/map';
import type { Facility } from '@/api/types';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { answer, callsTo, player, resetApi, sessionFor } from './support/api';

const mockPermission = jest.fn();
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: () => mockPermission(),
  getLastKnownPositionAsync: async () => ({ coords: { latitude: 33.7214567, longitude: 73.0432123 } }),
  getCurrentPositionAsync: async () => ({ coords: { latitude: 33.7214567, longitude: 73.0432123 } }),
}));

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
  answer('GET /sports', { json: [{ id: 'sport_futsal', name: 'Futsal' }] });
});
afterEach(async () => {
  await cleanup();
  await session.signOut();
});

const venue = (over: Partial<Facility> = {}): Facility => ({
  id: '5', name: 'Arena One', address: 'Street 4', area: 'F-7', region: 'Islamabad', rating: 4.5, reviewsCount: 3, sports: [{ id: 'sport_futsal', name: 'Futsal' }],
  courtsCount: 2, startingPricePerHour: 3000, openSlotsToday: 4, ...over,
});
const page = (data: Facility[]) => ({ data, page: 1, pageSize: 10, total: data.length, totalPages: 1 });
const ALL = 'GET /facilities?sport_id=all&page=1&page_size=10';

it('searches within 5 km once the player allows location, closest first, with a Near you row', async () => {
  await session.start(sessionFor(1, player));
  mockPermission.mockResolvedValue({ granted: true });
  answer(ALL, { json: page([venue(), venue({ id: '6', name: 'Far Field' })]) });
  answer('GET /facilities?sport_id=all&lat=33.721&lng=73.043&max_distance_km=5&sort=distance&page=1&page_size=10', { json: page([venue({ distanceKm: 0.84 })]) });
  answer('GET /facilities/nearby?lat=33.721&lng=73.043&limit=5', { json: { source: 'fallback', radiusKm: 10, data: [venue({ id: '7', name: 'Close Courts', distanceKm: 2.35 })] } });
  await show(<Discover />);
  expect(await screen.findByText('Far Field')).toBeTruthy();
  await fireEvent.press(screen.getByText('Within 5 km'));
  // Only about 100 m of precision leaves the phone.
  expect(await screen.findByText(/800 m away/)).toBeTruthy();
  expect(screen.queryByText('Far Field')).toBeNull();
  expect(await screen.findByLabelText('Close Courts, 2.4 km away')).toBeTruthy();
});

it('keeps working without location when the player says no', async () => {
  await session.start(sessionFor(1, player));
  mockPermission.mockResolvedValue({ granted: false });
  answer(ALL, { json: page([venue()]) });
  await show(<Discover />);
  await screen.findByText('Arena One');
  await fireEvent.press(screen.getByText('Within 10 km'));
  expect(await screen.findByText(/Allow it in your phone’s settings/)).toBeTruthy();
  expect(screen.getByText('Arena One')).toBeTruthy();
  expect(callsTo('GET /facilities/nearby?lat=33.721&lng=73.043&limit=5')).toHaveLength(0);
});

describe('the map', () => {
  const pin = (over = {}) => ({ id: '5', name: 'Arena One', area: 'F-7', region: 'Islamabad', lat: 33.72, lng: 73.05, sports: ['Futsal'], startingPricePerHour: 3000, rating: 4.5, reviewsCount: 3, ...over });
  const says = (message: object) => fireEvent(screen.getByTestId('map'), 'message', { nativeEvent: { data: JSON.stringify(message) } });
  const drawn = () => (jest.requireMock('react-native-webview') as { __injected: jest.Mock }).__injected.mock.calls.map(([script]) => String(script));

  it('opens from Discover with the filters in use', async () => {
    await session.start(sessionFor(1, player));
    answer(ALL, { json: page([venue()]) });
    await show(<Discover />);
    await fireEvent.press(await screen.findByTestId('open-map'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/map', params: { search: '', sport: 'all' } });
  });

  it('draws the venues, shows the tapped one and opens it', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { sport: 'all', lat: '33.721', lng: '73.043', radius: '5' };
    answer('GET /facilities/map?sport_id=all&lat=33.721&lng=73.043&max_distance_km=5', { json: { pins: [pin({ distanceKm: 0.8 }), pin({ id: '6', name: '</script><b>Bad' })], withoutLocation: 0 } });
    await show(<MapScreen />);
    await screen.findByLabelText('Map with 2 venues');
    expect(drawn()).toHaveLength(0); // nothing is sent before the page is ready
    await says({ type: 'ready' });
    await waitFor(() => expect(drawn().at(-1)).toContain('Arena One'));
    expect(drawn().at(-1)).not.toContain('</script>');
    await says({ type: 'pin', id: '5' });
    await fireEvent.press(await screen.findByLabelText('Arena One, see courts and times'));
    expect(router.push).toHaveBeenCalledWith('/facility/5');
  });

  it('searches the area the player moved to', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { sport: 'all' };
    answer('GET /facilities/map?sport_id=all', { json: { pins: [pin()], withoutLocation: 0 } });
    answer('GET /facilities/map?sport_id=all&min_lat=33.5&max_lat=33.6&min_lng=73&max_lng=73.1', { json: { pins: [], withoutLocation: 0 } });
    await show(<MapScreen />);
    await screen.findByLabelText('Map with 1 venue');
    expect(screen.queryByTestId('search-area')).toBeNull();
    await says({ type: 'area', bounds: { minLat: 33.5, maxLat: 33.6, minLng: 73, maxLng: 73.1 } });
    await fireEvent.press(await screen.findByTestId('search-area'));
    expect(await screen.findByText('No venues in this area.')).toBeTruthy();
    expect(screen.queryByTestId('search-area')).toBeNull();
  });

  it('opens nothing inside the map except its own page', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { sport: 'all' };
    answer('GET /facilities/map?sport_id=all', { json: { pins: [], withoutLocation: 0 } });
    const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await show(<MapScreen />);
    const asks = (url: string) => screen.getByTestId('map').props.onShouldStartLoadWithRequest({ url });
    expect(asks('https://matchify.test/')).toBe(true);
    expect(asks('https://evil.example/')).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
    expect(asks('https://www.openstreetmap.org/copyright')).toBe(false);
    expect(openUrl).toHaveBeenCalledWith('https://www.openstreetmap.org/copyright');
  });
});

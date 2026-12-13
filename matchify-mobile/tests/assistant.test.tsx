import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { router } from 'expo-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import Assistant from '@/app/(app)/assistant';
import { appRoute } from '@/api/assistant';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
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




describe('the chat assistant', () => {
  it('starts from suggestions, shows the answer, and follows its links inside the app', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /assistant/conversation', { json: { conversationId: null, messages: [] } });
    answer('POST /assistant/messages', ({ body }) => ({
      json: {
        conversationId: '12',
        language: 'en',
        messages: [
          { id: '1', sender: 'user', text: body.message, createdAt: new Date().toISOString() },
          { id: '2', sender: 'assistant', text: 'Open Discover, pick a venue and a free time.', actions: [{ label: 'Open Discover', path: '/discover' }, { label: 'Sign in', path: '/login' }], route: 'script', createdAt: new Date().toISOString() },
        ],
      },
    }));
    await show(<Assistant />);
    await fireEvent.press(await screen.findByText('How do I book a court?'));
    expect(await screen.findByText('Open Discover, pick a venue and a free time.')).toBeTruthy();
    expect(callsTo('POST /assistant/messages')[0]?.body).toEqual({ message: 'How do I book a court?' });
    // A link the app has no screen for is left out.
    expect(screen.queryByText('Sign in')).toBeNull();
    await fireEvent.press(screen.getByText('Open Discover'));
    expect(router.push).toHaveBeenCalledWith('/discover');

    // The follow-up goes to the same conversation.
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'and refunds?');
    await fireEvent.press(screen.getByTestId('chat-send'));
    await waitFor(() => expect(callsTo('POST /assistant/messages')).toHaveLength(2));
    expect(callsTo('POST /assistant/messages')[1]?.body).toEqual({ message: 'and refunds?', conversationId: '12' });
  });

  it('hands over to support from an answer', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /assistant/conversation', {
      json: { conversationId: '12', messages: [{ id: '2', sender: 'assistant', text: 'I can’t help with that.', actions: [{ label: 'Talk to support', handoff: { category: 'payment', priority: 'high' } }], createdAt: new Date().toISOString() }] },
    });
    answer('POST /assistant/handoff', { json: { id: '77', category: 'payment', priority: 'high', escalated: false } });
    await show(<Assistant />);
    await fireEvent.press(await screen.findByText('Talk to support'));
    await waitFor(() => expect(callsTo('POST /assistant/handoff')[0]?.body).toEqual({ conversationId: '12', category: 'payment' }));
  });

  it('maps the website’s links to the app’s screens', () => {
    expect(appRoute('/discover/5')).toBe('/facility/5');
    expect(appRoute('/my-bookings')).toBe('/bookings');
    expect(appRoute('/bookings?status=pending')).toBe('/bookings');
    expect(appRoute('/analytics')).toBe('/insights');
    expect(appRoute('/settings/booking')).toBeNull();
  });
});

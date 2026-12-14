import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { router } from 'expo-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import Assistant from '@/app/(app)/assistant';
import Rivals from '@/app/(app)/rivals';
import EditProfile from '@/app/(app)/settings/profile';
import { AskAssistant } from '@/components/ai/AskAssistant';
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





// The additions made after checking the app against the FYP proposal.
describe('assistant: question from a help prompt, and the reply language', () => {
  it('a help prompt opens the Assistant with the question ready', async () => {
    await show(<AskAssistant question="How do refunds work?" label="Questions about paying? Ask the assistant" />);
    await fireEvent.press(screen.getByText('Questions about paying? Ask the assistant'));
    expect(router.push).toHaveBeenCalledWith('/assistant?q=How%20do%20refunds%20work%3F');
  });

  it('fills in the question it was opened with, and sends the chosen language', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { q: 'How do refunds work?' };
    answer('GET /assistant/conversation', { json: { conversationId: null, messages: [] } });
    answer('POST /assistant/messages', ({ body }) => ({
      json: { conversationId: '3', language: 'ur-roman', messages: [{ id: '1', sender: 'user', text: body.message, createdAt: new Date().toISOString() }] },
    }));
    await show(<Assistant />);
    expect((await screen.findByTestId('chat-input')).props.value).toBe('How do refunds work?');
    await fireEvent.press(screen.getByText('Roman Urdu'));
    await fireEvent.press(screen.getByTestId('chat-send'));
    await waitFor(() => expect(callsTo('POST /assistant/messages')).toHaveLength(1));
    expect(callsTo('POST /assistant/messages')[0]?.body).toEqual({ message: 'How do refunds work?', preferredLanguage: 'ur-roman' });
  });
});

describe('date of birth in the profile', () => {
  it('players can add one (checked first); it goes to the server', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /users/me', { json: { id: '7', fullName: 'Ahmed Khan', email: 'ahmed@gmail.com', phone: '03001234567', role: 'player', dateOfBirth: null } });
    answer('PATCH /users/me', ({ body }) => ({ json: { id: '7', fullName: body.full_name, email: 'ahmed@gmail.com', phone: body.phone, role: 'player', dateOfBirth: body.date_of_birth } }));
    await show(<EditProfile />);
    const dob = await screen.findByLabelText('Date of birth (optional)');
    await fireEvent.changeText(dob, '2030-01-01');
    await fireEvent.press(screen.getByText('Save'));
    expect(await screen.findByText('Enter a real date of birth between 10 and 100 years ago.')).toBeTruthy();
    await fireEvent.changeText(dob, '1985-04-21');
    await fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(callsTo('PATCH /users/me')).toHaveLength(1));
    expect(callsTo('PATCH /users/me')[0]?.body).toEqual({ full_name: 'Ahmed Khan', phone: '03001234567', date_of_birth: '1985-04-21' });
  });

  it('owners don’t see it, and their save leaves it out', async () => {
    await session.start(sessionFor(1, { ...player, role: 'ground_owner' }));
    answer('GET /users/me', { json: { id: '7', fullName: 'Hamza Azeem', email: 'hamza@gmail.com', phone: '03001234567', role: 'ground_owner', dateOfBirth: null } });
    answer('PATCH /users/me', ({ body }) => ({ json: { id: '7', fullName: body.full_name, email: 'hamza@gmail.com', phone: body.phone, role: 'ground_owner' } }));
    await show(<EditProfile />);
    await screen.findByText('Save');
    expect(screen.queryByLabelText('Date of birth (optional)')).toBeNull();
    await fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(callsTo('PATCH /users/me')).toHaveLength(1));
    expect(callsTo('PATCH /users/me')[0]?.body).toEqual({ full_name: 'Hamza Azeem', phone: '03001234567' });
  });
});

describe('player rivals', () => {
  it('lists players met on the other side of pickup matches', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /rivals', { json: { optedIn: true, teams: [], rivals: [], challenges: [], blocked: [] } });
    answer('GET /rivals/players', { json: [{ player: { id: '9', name: 'Bilal Shah' }, sport: 'Futsal', played: 2, lastPlayed: '2026-12-10', tier: 'regular', active: true, mutual: true }] });
    await show(<Rivals />);
    expect(await screen.findByText('Bilal Shah')).toBeTruthy();
    expect(screen.getByText('Regular · Futsal · 2 games · rated each other')).toBeTruthy();
    await fireEvent.press(screen.getByText('Bilal Shah'));
    expect(router.push).toHaveBeenCalledWith('/player/9');
  });
});

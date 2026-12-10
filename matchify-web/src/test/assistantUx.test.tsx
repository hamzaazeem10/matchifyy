// Phase 5.4: the chat widget's buttons, links, keyboard and on-screen keyboard behaviour, and where its links lead for
// each kind of user. Only `fetch` is replaced (answers in the backend's documented shapes); nothing reaches a server.
import appRoutesSource from '@/routes/AppRoutes.tsx?raw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { AuthProvider } from '@/context/AuthProvider';
import { ToastProvider } from '@/context/ToastProvider';
import { Login } from '@/pages/auth/Login';
import { renderApp, signInAs } from '@/test/renderApp';
import { ROUTE_RULES, routeAccess } from '@/utils/routeAccess';
import type { AssistantAction } from '@/types';

vi.mock('@/services/api', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/services/api')>();
  return { ...mod, isLive: (m: string) => m === 'ai' || mod.isLive(m) };
});

const WAIT = { timeout: 8000 };
interface Call { path: string; method: string; body: Record<string, unknown> | undefined }
let calls: Call[] = [];
let handler: (c: Call) => Response | Promise<Response> = () => json(404, { message: 'Not found' });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const c: Call = { path: String(input).replace(/^.*?\/api/, ''), method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(c);
      return handler(c);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  handler = () => json(404, { message: 'Not found' });
});

const posts = () => calls.filter((c) => c.method === 'POST' && c.path.startsWith('/assistant/'));
const classification = { intent: null, confidence: 0, source: 'rules', entities: {}, requiresAuth: false, requiresLiveData: true };

/** A visitor's answers: each request gets the next one. */
function guestReplies(replies: { text: string; actions?: AssistantAction[]; language?: string }[]) {
  let n = 0;
  return (c: Call) => {
    if (c.path !== '/assistant/guest/messages') return json(404, { message: 'Not found' });
    const r = replies[Math.min(n++, replies.length - 1)]!;
    const now = new Date().toISOString();
    return json(200, {
      messages: [
        { id: `g-${n}-u`, sender: 'user', text: c.body!.message, createdAt: now },
        { id: `g-${n}-a`, sender: 'assistant', text: r.text, ...(r.actions ? { actions: r.actions } : {}), route: 'script', createdAt: now },
      ],
      language: r.language ?? 'en',
      topic: null,
      route: 'script',
      intent: null,
      classification,
    });
  };
}

/** A signed-in user's empty conversation, then one answer with these buttons. */
function signedInReply(actions: AssistantAction[]) {
  return (c: Call) => {
    const now = new Date().toISOString();
    if (c.path === '/assistant/conversation') return json(200, { conversationId: null, messages: [] });
    if (c.path === '/assistant/messages') {
      return json(201, { conversationId: '9', messages: [{ id: '1', sender: 'user', text: c.body!.message, createdAt: now }, { id: '2', sender: 'assistant', text: 'Here you go.', actions, route: 'script', createdAt: now }], intent: null, route: 'script', language: 'en', classification });
    }
    return json(404, { message: 'Not found' });
  };
}

async function openChat(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Open the Matchify assistant' }, WAIT));
  return screen.findByRole('dialog', { name: 'Matchify assistant' });
}

const ACTIONS: AssistantAction[] = [
  { label: 'Friday 11 Dec 2026', say: 'Is Kickoff Arena free on Friday or Saturday? (2026-12-11)' },
  { label: 'ہفتہ 12 Dec 2026 ' + 'بہت لمبا نام '.repeat(12), say: 'کیا Kickoff Arena جمعہ یا ہفتہ کو خالی ہے؟ (2026-12-12)' },
  { label: 'Kickoff Arena', path: '/discover/7?date=2026-12-12' },
];

describe('buttons: big enough to tap, reachable by keyboard, never sent twice', () => {
  it('every button in the chat has a 44px tap target and a visible keyboard focus style', async () => {
    handler = guestReplies([{ text: 'Which day do you mean?', actions: ACTIONS }]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    const tap = (b: Element) => /\b(min-h-11|h-11)\b/.test(b.className) && /focus-visible:(outline|ring)/.test(b.className);
    // The starters, the header's Close, and Send.
    expect(within(chat).getAllByRole('button').length).toBeGreaterThan(3);
    for (const b of within(chat).getAllByRole('button')) expect(tap(b), b.textContent ?? b.getAttribute('aria-label') ?? '').toBe(true);
    await user.type(within(chat).getByLabelText('Message'), 'Is Kickoff Arena free on Friday or Saturday?{Enter}');
    await within(chat).findByRole('button', { name: 'Friday 11 Dec 2026' }, WAIT);
    // The answer's buttons, Clear conversation, and the rest.
    for (const b of within(chat).getAllByRole('button')) expect(tap(b), b.textContent ?? b.getAttribute('aria-label') ?? '').toBe(true);
  });

  it('long Urdu and English labels wrap inside the panel instead of overflowing; Urdu reads right to left', async () => {
    handler = guestReplies([{ text: 'کون سا دن؟', actions: ACTIONS, language: 'ur' }]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'جمعہ یا ہفتہ؟{Enter}');
    const urdu = await within(chat).findByRole('button', { name: /^ہفتہ 12 Dec 2026/ }, WAIT);
    expect(urdu.getAttribute('dir')).toBe('rtl');
    expect(urdu.className).toMatch(/max-w-full/);
    expect(urdu.className).toMatch(/overflow-wrap:anywhere/);
    expect(urdu.parentElement!.className).toMatch(/flex-wrap/);
  });

  it('a button can be used from the keyboard (focus it, press Enter) and sends its message once', async () => {
    let release!: () => void;
    const replies = guestReplies([{ text: 'Which day do you mean?', actions: ACTIONS }, { text: 'Open slots on Friday: …' }]);
    handler = (c) => (posts().length === 2 ? new Promise<Response>((r) => (release = () => r(replies(c) as Response))) : replies(c));
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'Friday or Saturday?{Enter}');
    const friday = await within(chat).findByRole('button', { name: 'Friday 11 Dec 2026' }, WAIT);
    friday.focus();
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}'); // a second press while the answer is on its way
    await user.click(friday);
    expect(posts()).toHaveLength(2);
    expect(posts()[1]!.body!.message).toBe(ACTIONS[0]!.say);
    release();
    await within(chat).findByText('Open slots on Friday: …', {}, WAIT);
    expect(posts()).toHaveLength(2);
  });

  it('pressing a button keeps what the user was typing, even when sending fails (and nothing is put in the box)', async () => {
    const replies = guestReplies([{ text: 'Which day do you mean?', actions: ACTIONS }]);
    handler = (c) => (posts().length >= 2 ? json(503, {}) : replies(c));
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    const input = within(chat).getByLabelText('Message') as HTMLInputElement;
    await user.type(input, 'Friday or Saturday?{Enter}');
    const friday = await within(chat).findByRole('button', { name: 'Friday 11 Dec 2026' }, WAIT);
    await user.type(input, 'actually, what about Sunday');
    await user.click(friday);
    expect((await within(chat).findByRole('alert', {}, WAIT)).textContent).toBe('The assistant isn’t available right now. Please try again in a moment.');
    expect(input.value).toBe('actually, what about Sunday');
    // The button is still there to press again.
    expect((within(chat).getByRole('button', { name: 'Friday 11 Dec 2026' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows how many characters are left near the 500 limit', async () => {
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    const input = within(chat).getByLabelText('Message') as HTMLInputElement;
    await user.click(input);
    await user.paste('a'.repeat(300));
    expect(within(chat).queryByText(/characters/)).toBeNull();
    await user.paste('b'.repeat(200));
    expect(within(chat).getByText('500/500 characters (the limit)')).toBeTruthy();
    expect(input.getAttribute('aria-describedby')).toBe('assistant-input-count');
  });
});

describe('mixed Urdu, English and numbers', () => {
  it('keeps each English/number run together, left to right, inside a right-to-left answer; the text itself is unchanged', async () => {
    const text = 'Kickoff Arena کے لیے ہفتہ 12 Dec 2026 کو خالی سلاٹس:\n• 8:00 PM–9:00 PM: Futsal A (Futsal)، PKR 2,500';
    handler = guestReplies([{ text, language: 'ur', actions: [{ label: 'جمعہ 11 Dec 2026', say: 'x (2026-12-11)' }] }]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'کیا Kickoff Arena ہفتہ کو خالی ہے؟{Enter}');
    const button = await within(chat).findByRole('button', { name: 'جمعہ 11 Dec 2026' }, WAIT);
    const answer = chat.querySelectorAll('ul > li > p')[1]!;
    expect(answer.getAttribute('dir')).toBe('rtl');
    const runs = [...answer.querySelectorAll('bdi')].map((b) => [b.getAttribute('dir'), b.textContent]);
    expect(runs).toEqual([
      ['ltr', 'Kickoff Arena'],
      ['ltr', '12 Dec 2026'],
      ['ltr', '8:00 PM–9:00 PM: Futsal A'], // the start time stays with its slot, not next to "PKR"
      ['ltr', 'Futsal'],
      ['ltr', 'PKR 2,500'],
    ]);
    expect(answer.textContent).toBe(`Assistant: ${text}`); // what a screen reader or copy gets
    expect([...button.querySelectorAll('bdi')].map((b) => b.textContent)).toEqual(['11 Dec 2026']);
    // The user's own Urdu message is right to left too.
    const userBubble = chat.querySelectorAll('ul > li > p')[0]!;
    expect(userBubble.getAttribute('dir')).toBe('rtl');
  });

  it('leaves left-to-right messages alone', async () => {
    handler = guestReplies([{ text: 'Open slots on Friday 11 Dec 2026: 6:00 PM, PKR 2,500', language: 'en' }]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'slots friday{Enter}');
    await within(chat).findByText(/Open slots on Friday/, {}, WAIT);
    expect(chat.querySelectorAll('bdi')).toHaveLength(0);
  });
});

describe('links in answers go where this person can go', () => {
  it('a visitor’s venue link opens the public venue page; a link that needs an account says so and opens sign-in', async () => {
    handler = guestReplies([{ text: 'Open slots for Kickoff Arena: …', actions: [...ACTIONS, { label: 'My bookings', path: '/my-bookings' }] }]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'Kickoff Arena slots{Enter}');
    const venue = await within(chat).findByRole('button', { name: 'Kickoff Arena' }, WAIT);
    expect(venue.querySelector('svg')).toBeNull(); // no lock: anyone can open it
    const mine = within(chat).getByRole('button', { name: 'My bookings (sign in to open)' });
    expect(mine.querySelector('svg')).toBeTruthy(); // the lock
    await user.click(mine);
    expect(await screen.findByRole('heading', { name: 'Welcome back' }, WAIT)).toBeTruthy(); // the sign-in page
    expect(screen.queryByRole('dialog', { name: 'Matchify assistant' })).toBeNull();
  });

  it('an owner isn’t offered player-only pages (booking, My bookings) that would only say “Unauthorized”; venues are public', async () => {
    handler = signedInReply([{ label: 'Kickoff Arena', path: '/discover/7' }, { label: 'Book now', path: '/book/7' }, { label: 'My bookings', path: '/my-bookings' }, { label: 'Schedule', path: '/schedule' }, { label: 'Tell me more', say: 'Tell me more' }]);
    signInAs('ground_owner');
    const user = userEvent.setup();
    renderApp('/settings');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'prices at Kickoff Arena{Enter}');
    await within(chat).findByText('Here you go.', {}, WAIT);
    expect(within(chat).getByRole('button', { name: 'Kickoff Arena' })).toBeTruthy();
    expect(within(chat).queryByRole('button', { name: 'Book now' })).toBeNull();
    expect(within(chat).queryByRole('button', { name: 'My bookings' })).toBeNull();
    expect(within(chat).getByRole('button', { name: 'Schedule' })).toBeTruthy();
    expect(within(chat).getByRole('button', { name: 'Tell me more' })).toBeTruthy();
  });

  it('a player isn’t offered the owners’ Payments page; Wallet and the venue are', async () => {
    handler = signedInReply([{ label: 'Payments', path: '/payments' }, { label: 'Wallet', path: '/wallet' }, { label: 'Kickoff Arena', path: '/discover/7' }]);
    signInAs('player');
    const user = userEvent.setup();
    renderApp('/settings');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'my payments{Enter}');
    await within(chat).findByText('Here you go.', {}, WAIT);
    expect(within(chat).queryByRole('button', { name: 'Payments' })).toBeNull();
    expect(within(chat).getByRole('button', { name: 'Wallet' })).toBeTruthy();
    expect(within(chat).getByRole('button', { name: 'Kickoff Arena' })).toBeTruthy();
  });
});

describe('signing in returns to the whole address', () => {
  function Where() {
    const l = useLocation();
    return <p>at {`${l.pathname}${l.search}`} from {(l.state as { from?: string } | null)?.from ?? '-'}</p>;
  }
  function app(entry: string | { pathname: string; state: unknown }) {
    return render(
      <MemoryRouter initialEntries={[entry]}>
        <AuthProvider>
          <ToastProvider>
            <Routes>
              <Route path="/login" element={typeof entry === 'string' ? <Where /> : <Login />} />
              <Route element={<ProtectedRoute />}>
                <Route path="/book/:id" element={<Where />} />
                <Route path="/dashboard" element={<Where />} />
              </Route>
            </Routes>
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );
  }

  it('a protected page keeps its query (the day, the sort) for after sign-in', () => {
    app('/book/7?date=2026-12-12');
    expect(screen.getByText('at /login from /book/7?date=2026-12-12')).toBeTruthy();
  });

  it('after sign-in: back to that page if the account can open it, otherwise the dashboard', async () => {
    signInAs('player');
    const { unmount } = app({ pathname: '/login', state: { from: '/book/7?date=2026-12-12' } });
    expect(await screen.findByText(/^at \/book\/7\?date=2026-12-12/)).toBeTruthy();
    unmount();
    localStorage.clear();
    signInAs('ground_owner');
    app({ pathname: '/login', state: { from: '/book/7?date=2026-12-12' } });
    expect(await screen.findByText(/^at \/dashboard/)).toBeTruthy();
  });
});

describe('routeAccess', () => {
  it('matches who can open each page', () => {
    // Venue pages are public and read-only; booking is players only.
    expect(routeAccess('/discover/7?date=2026-12-12', null)).toBe('open');
    expect(routeAccess('/discover', 'player')).toBe('open');
    expect(routeAccess('/discover', 'ground_owner')).toBe('open');
    expect(routeAccess('/book/7', null)).toBe('sign-in');
    expect(routeAccess('/book/7', 'team_captain')).toBe('open');
    expect(routeAccess('/book/7', 'ground_owner')).toBe('no-access');
    expect(routeAccess('/my-bookings', null)).toBe('sign-in');
    expect(routeAccess('/payments', 'player')).toBe('no-access');
    expect(routeAccess('/payments', 'ground_owner')).toBe('open');
    expect(routeAccess('/bookings?status=pending', 'facility_staff')).toBe('open');
    expect(routeAccess('/book/3', 'player')).toBe('open'); // "book" is not "bookings"
    expect(routeAccess('/support', 'admin')).toBe('open');
    expect(routeAccess('/login', null)).toBe('open');
    expect(routeAccess('/register', 'player')).toBe('open');
    expect(routeAccess('/some-new-page', null)).toBe('sign-in');
  });

  it('never follows a link out of the app', () => {
    for (const p of ['//evil.example/x', 'https://evil.example', 'javascript:alert(1)', 'discover']) expect(routeAccess(p, 'player')).toBe('no-access');
  });

  it('has a rule for every page in AppRoutes (so a new page can’t be offered to the wrong people unnoticed)', () => {
    const segments = [...appRoutesSource.matchAll(/path="\/([^"/*]*)/g)].map((m) => m[1]!);
    expect(segments.length).toBeGreaterThan(20);
    for (const s of new Set(segments)) expect(Object.hasOwn(ROUTE_RULES, s), `no rule for /${s}`).toBe(true);
  });
});

describe('the on-screen keyboard', () => {
  it('lifts the panel above a keyboard that covers the bottom of the screen, and drops it again when it closes', async () => {
    const vv = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, width: 360 });
    vi.stubGlobal('visualViewport', vv);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    expect(chat.getAttribute('style')).toBeNull();
    vv.height = window.innerHeight - 300; // a 300px keyboard
    vv.dispatchEvent(new Event('resize'));
    await waitFor(() => expect(chat.getAttribute('data-keyboard-inset')).toBe('300'));
    expect(chat.style.bottom.replace(/\s/g, '')).toMatch(/^calc\((0\.75rem\+300px|300px\+0\.75rem)\)$/);
    expect(chat.style.maxHeight).toContain(`${window.innerHeight - 300}px`);
    vv.height = window.innerHeight;
    vv.dispatchEvent(new Event('resize'));
    await waitFor(() => expect(chat.getAttribute('data-keyboard-inset')).toBe('0'));
    expect(chat.style.bottom).toBe('');
    expect(chat.style.maxHeight).toBe('');
  });
});

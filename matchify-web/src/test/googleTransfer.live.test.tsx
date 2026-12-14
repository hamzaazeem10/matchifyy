import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType } from 'react';

/** Sign in with Google and bank-transfer booking against a mocked backend, with the modules live. */
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const WAIT = { timeout: 4000 };

type Route = (url: string, init: RequestInit) => Response | undefined;
let routes: Route[] = [];
const calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
  calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined });
  for (const r of routes) {
    const hit = r(url, init);
    if (hit) return hit;
  }
  return respond({});
});

let googleCallback: ((r: { credential?: string }) => void) | null = null;
const fakeGoogle = {
  accounts: {
    id: {
      initialize: vi.fn((cfg: { callback: (r: { credential?: string }) => void }) => {
        googleCallback = cfg.callback;
      }),
      renderButton: vi.fn((el: HTMLElement) => {
        el.innerHTML = '<button type="button">Google button</button>';
      }),
    },
  },
};

let mods: {
  authService: typeof import('@/services/authService').authService;
  MemoryRouter: typeof import('react-router-dom').MemoryRouter;
  AppRoutes: ComponentType;
  AuthProvider: typeof import('@/context/AuthProvider').AuthProvider;
  ToastProvider: typeof import('@/context/ToastProvider').ToastProvider;
  PaymentStep: typeof import('@/components/booking/PaymentStep').PaymentStep;
};

beforeAll(async () => {
  vi.stubEnv('VITE_LIVE_MODULES', 'auth,venues,bookings');
  vi.resetModules();
  vi.stubGlobal('fetch', fetchMock);
  window.google = fakeGoogle as unknown as Window['google'];
  mods = {
    authService: (await import('@/services/authService')).authService,
    MemoryRouter: (await import('react-router-dom')).MemoryRouter,
    AppRoutes: (await import('@/routes/AppRoutes')).AppRoutes,
    AuthProvider: (await import('@/context/AuthProvider')).AuthProvider,
    ToastProvider: (await import('@/context/ToastProvider')).ToastProvider,
    PaymentStep: (await import('@/components/booking/PaymentStep')).PaymentStep,
  };
});

afterEach(() => {
  routes = [];
  calls.length = 0;
  localStorage.clear();
  sessionStorage.clear();
});

afterAll(() => {
  delete window.google;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('Sign in with Google', () => {
  it('reads the client ID from the server', async () => {
    routes = [(url) => (url === '/api/auth/providers' ? respond({ google: { clientId: 'abc.apps.googleusercontent.com' } }) : undefined)];
    expect(await mods.authService.googleClientId()).toBe('abc.apps.googleusercontent.com');
    routes = [(url) => (url === '/api/auth/providers' ? respond({ google: null }) : undefined)];
    expect(await mods.authService.googleClientId()).toBeNull();
  });

  it('shows a Matchify-styled Google button in both themes, with Google’s own button invisibly on top for the click', async () => {
    routes = [(url) => (url === '/api/auth/providers' ? respond({ google: { clientId: 'abc.apps.googleusercontent.com' } }) : undefined)];
    fakeGoogle.accounts.id.renderButton.mockClear();
    const { MemoryRouter, AuthProvider, ToastProvider, AppRoutes } = mods;
    const { container } = render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <ToastProvider>
            <AppRoutes />
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );
    const google = await screen.findByText('Google button', {}, WAIT);
    // Google's button (which does the sign-in) sits in the transparent layer over the visible one.
    const overlay = container.ownerDocument.querySelector('.gsi-overlay')!;
    expect(overlay.contains(google)).toBe(true);
    expect(overlay.className).toContain('opacity-0');
    expect(fakeGoogle.accounts.id.renderButton).toHaveBeenLastCalledWith(overlay, expect.objectContaining({ size: 'large', text: 'signin_with' }));
    // The visible button: Matchify's shape and colours, Google's G and wording.
    const visible = screen.getByText('Sign in with Google').closest('span')!;
    expect(visible.className).toContain('rounded-full');
    expect(visible.querySelector('svg path[fill="#4285F4"]')).toBeTruthy();
  });

  it('hides the button when the server has no Google client ID', async () => {
    routes = [(url) => (url === '/api/auth/providers' ? respond({ google: null }) : undefined)];
    const { MemoryRouter, AuthProvider, ToastProvider, AppRoutes } = mods;
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <ToastProvider>
            <AppRoutes />
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: /welcome back/i }, WAIT);
    await waitFor(() => expect(calls.some((c) => c.url === '/api/auth/providers')).toBe(true));
    expect(screen.queryByText('Google button')).toBeNull();
  });

  it('a new Google account finishes sign-up with a role and mobile number', async () => {
    const session = { token: 't', user: { id: '9', full_name: 'Ayesha Malik', email: 'ayesha@gmail.com', role: 'ground_owner', email_verified: true, google_only: true } };
    routes = [
      (url) => (url === '/api/auth/providers' ? respond({ google: { clientId: 'abc.apps.googleusercontent.com' } }) : undefined),
      (url, init) => {
        if (url !== '/api/auth/google') return undefined;
        const body = JSON.parse(String(init.body));
        return body.role ? respond(session, 201) : respond({ needsSignup: true, email: 'ayesha@gmail.com', full_name: 'Ayesha Malik' });
      },
    ];
    const { MemoryRouter, AuthProvider, ToastProvider, AppRoutes } = mods;
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <ToastProvider>
            <AppRoutes />
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Google button', {}, WAIT)).toBeTruthy();
    expect(fakeGoogle.accounts.id.initialize).toHaveBeenCalledWith(expect.objectContaining({ client_id: 'abc.apps.googleusercontent.com' }));

    googleCallback!({ credential: 'google-id-token-123' });
    expect(await screen.findByRole('heading', { name: /finish creating your account/i }, WAIT)).toBeTruthy();
    expect(screen.getByText(/signed in with google as ayesha@gmail.com/i)).toBeTruthy();

    // A bad number is caught before the server.
    await user.click(screen.getByText('Ground Owner'));
    await user.type(screen.getByLabelText('Mobile number'), '12345');
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText(/valid pakistani mobile number/i)).toBeTruthy();

    await user.clear(screen.getByLabelText('Mobile number'));
    await user.type(screen.getByLabelText('Mobile number'), '0300 1234567');
    await user.click(screen.getByRole('button', { name: /create account/i }));
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/auth/google')).toHaveLength(2), WAIT);
    expect(calls.filter((c) => c.url === '/api/auth/google').at(-1)!.body).toMatchObject({
      credential: 'google-id-token-123',
      role: 'ground_owner',
      phone: '0300 1234567',
      full_name: 'Ayesha Malik',
    });
    // Signed in: the stored session is the one the server returned.
    await waitFor(() => expect(JSON.parse(localStorage.getItem('matchify_session') ?? 'null')?.user?.email).toBe('ayesha@gmail.com'), WAIT);
  });
});

describe('paying for a booking by bank transfer', () => {
  const facility = { id: '12', name: 'Arena', rules: { requireAdvancePayment: false } } as never;
  const chosen = { court: { id: '3' }, date: '2026-12-20', slot: { id: '44', price: 3000 } } as never;

  it('offers no card, explains the transfer, and books with bank_transfer', async () => {
    localStorage.setItem('matchify_session', JSON.stringify({ user: { id: '7', full_name: 'P', email: 'p@x.pk', role: 'player' }, token: 't' }));
    const booked = vi.fn();
    routes = [
      (url) => (url === '/api/wallet' ? respond({ balance: 0, recent: [], demoMoney: false }) : undefined),
      (url) => (url === '/api/bookings' ? respond({ booking: { id: '88', reference: 'MF-88' }, outcome: 'pending' }, 201) : undefined),
    ];
    const { MemoryRouter, AuthProvider, ToastProvider, PaymentStep } = mods;
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AuthProvider>
          <ToastProvider>
            <PaymentStep facility={facility} chosen={chosen} onBack={() => undefined} onBooked={booked} onSlotTaken={() => undefined} />
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );
    await user.click(await screen.findByLabelText(/bank transfer or qr/i, {}, WAIT));
    expect(screen.queryByText(/card/i)).toBeNull();
    expect(screen.getByText(/the venue confirms your booking once it sees the money/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /confirm booking/i }));
    await waitFor(() => expect(booked).toHaveBeenCalled(), WAIT);
    expect(calls.find((c) => c.url === '/api/bookings')!.body).toMatchObject({ slot_id: '44', payment_method: 'bank_transfer' });
  });
});

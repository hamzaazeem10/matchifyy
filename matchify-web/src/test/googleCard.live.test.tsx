import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType } from 'react';

/** Sign in with Google and card payments (Stripe Checkout) against a mocked backend, with the modules live. */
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
  walletService: typeof import('@/services/walletService').walletService;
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
    walletService: (await import('@/services/walletService')).walletService,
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

describe('card payment service calls', () => {
  it('starts a Stripe checkout and confirms it', async () => {
    routes = [(url) => (url === '/api/wallet/card-checkout' ? respond({ checkoutId: 'cs_test_1', url: 'https://checkout.stripe.com/x' }, 201) : undefined)];
    const started = await mods.walletService.startCardCheckout(2500, '/wallet', 'k-1');
    expect(started.url).toBe('https://checkout.stripe.com/x');
    expect(calls.at(-1)).toEqual({ url: '/api/wallet/card-checkout', method: 'POST', body: { amount: 2500, return_path: '/wallet', idempotency_key: 'k-1' } });
    await mods.walletService.confirmCardCheckout('cs_test_1');
    expect(calls.at(-1)).toEqual({ url: '/api/wallet/card-checkout/confirm', method: 'POST', body: { checkout_id: 'cs_test_1' } });
  });
});

describe('Sign in with Google', () => {
  it('reads the client ID from the server', async () => {
    routes = [(url) => (url === '/api/auth/providers' ? respond({ google: { clientId: 'abc.apps.googleusercontent.com' } }) : undefined)];
    expect(await mods.authService.googleClientId()).toBe('abc.apps.googleusercontent.com');
    routes = [(url) => (url === '/api/auth/providers' ? respond({ google: null }) : undefined)];
    expect(await mods.authService.googleClientId()).toBeNull();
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

describe('paying for a booking by card (Stripe)', () => {
  const facility = { id: '12', name: 'Arena', rules: { requireAdvancePayment: false } } as never;
  const chosen = { court: { id: '3' }, date: '2026-12-20', slot: { id: '44', price: 3000 } } as never;

  it('offers a card when the server takes cards, and sends the player to Stripe with the way back', async () => {
    localStorage.setItem('matchify_session', JSON.stringify({ user: { id: '7', full_name: 'P', email: 'p@x.pk', role: 'player' }, token: 't' }));
    routes = [
      (url) => (url === '/api/wallet' ? respond({ balance: 0, recent: [], demoMoney: false, cardPayments: true }) : undefined),
      (url) => (url === '/api/wallet/card-checkout' ? respond({ checkoutId: 'cs_test_2', url: 'https://checkout.stripe.com/pay' }, 201) : undefined),
    ];
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { MemoryRouter, AuthProvider, ToastProvider, PaymentStep } = mods;
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AuthProvider>
          <ToastProvider>
            <PaymentStep facility={facility} chosen={chosen} onBack={() => undefined} onBooked={() => undefined} onSlotTaken={() => undefined} />
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );
    await user.click(await screen.findByLabelText(/debit or credit card/i, {}, WAIT));
    expect(screen.getByText(/4242 4242 4242 4242/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /continue to card payment/i }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/pay'), WAIT);
    const start = calls.find((c) => c.url === '/api/wallet/card-checkout')!;
    expect(start.body!.amount).toBe(3000);
    expect(String(start.body!.return_path)).toMatch(/^\/book\/12\?court=3&date=2026-12-20&slot=44&pay=card&key=/);
  });

  it('back from Stripe: confirms the payment, then books from the wallet with the same key', async () => {
    localStorage.setItem('matchify_session', JSON.stringify({ user: { id: '7', full_name: 'P', email: 'p@x.pk', role: 'player' }, token: 't' }));
    const booked = vi.fn();
    routes = [
      (url) => (url === '/api/wallet' ? respond({ balance: 3000, recent: [], demoMoney: false, cardPayments: true }) : undefined),
      (url) => (url === '/api/wallet/card-checkout/confirm' ? respond({ status: 'paid', amount: 3000, balance: 3000, credited: true }) : undefined),
      (url) => (url === '/api/bookings' ? respond({ booking: { id: '88', reference: 'MF-88' }, outcome: 'confirmed' }, 201) : undefined),
    ];
    const { MemoryRouter, AuthProvider, ToastProvider, PaymentStep } = mods;
    render(
      <MemoryRouter>
        <AuthProvider>
          <ToastProvider>
            <PaymentStep
              facility={facility}
              chosen={chosen}
              onBack={() => undefined}
              onBooked={booked}
              onSlotTaken={() => undefined}
              cardReturn={{ checkoutId: 'cs_test_2', key: '6f1c1e2a-0000-4000-8000-000000000001' }}
            />
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(booked).toHaveBeenCalled(), WAIT);
    expect(calls.find((c) => c.url === '/api/bookings')!.body).toEqual({ slot_id: '44', payment_method: 'wallet', idempotency_key: '6f1c1e2a-0000-4000-8000-000000000001' });
  });
});

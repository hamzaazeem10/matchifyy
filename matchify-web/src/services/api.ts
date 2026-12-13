// Centralized API client. Every service module goes through this file.
//
// Modules move from mock data to the real backend one at a time. VITE_LIVE_MODULES lists the
// ones that are live, e.g. "auth" or "auth,facilities"; "all" switches every module.
// Services ask isLive('<module>'); services not yet moved still check USE_MOCK_DATA.

import type { AuthUser } from '@/types';
import { sessionStore } from './sessionStore';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';

const liveModules = new Set(
  String(import.meta.env.VITE_LIVE_MODULES ?? '')
    .split(',')
    .map((m) => m.trim().toLowerCase())
    .filter(Boolean)
);

/** True when this module talks to the real backend instead of mock data. */
export function isLive(module: string): boolean {
  return liveModules.has('all') || liveModules.has(module.toLowerCase());
}

/** For services that have not been connected yet. Goes false only when every module is live. */
export const USE_MOCK_DATA = !liveModules.has('all');

class ApiRequestError extends Error {
  statusCode?: number;
  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.statusCode = statusCode;
  }
}

interface RequestOptions extends RequestInit {
  params?: Record<string, string | number | boolean | undefined>;
}

// Endpoints where a 401 means "wrong credentials" or "no session", not "access token expired".
/** Sent on every API call; the server requires it where only the sign-in cookie is used (refresh, logout), against CSRF. */
const CLIENT_HEADERS = { 'X-Matchify-Client': 'web' };

const NO_REFRESH_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/forgot-password', '/auth/reset-password', '/auth/verify-email', '/auth/email-domains', '/auth/google', '/auth/providers'];

/** ok: new token. rejected: the server says the session is over. offline: the server couldn't be reached. */
type RefreshResult = 'ok' | 'rejected' | 'offline';
let refreshInFlight: Promise<RefreshResult> | null = null;

/**
 * Exchanges the httpOnly refresh cookie for a new access token. Concurrent callers share
 * one request, because the backend rotates the refresh token and would reject a second use.
 */
function refreshAccessToken(): Promise<RefreshResult> {
  refreshInFlight ??= (async () => {
    try {
      const init: RequestInit = { method: 'POST', credentials: 'include', headers: CLIENT_HEADERS };
      let res = await fetch(`${API_BASE_URL}/auth/refresh`, init);
      // 409: another tab refreshed a moment ago and the browser now holds its new cookie, so try once more.
      if (res.status === 409) {
        await new Promise((r) => setTimeout(r, 300));
        res = await fetch(`${API_BASE_URL}/auth/refresh`, init);
      }
      if (!res.ok) return res.status === 401 || res.status === 403 ? 'rejected' : 'offline';
      const body = (await res.json()) as { token?: string; user?: AuthUser };
      if (!body.token) return 'rejected';
      sessionStore.replace(body.token, body.user);
      return 'ok';
    } catch {
      return 'offline';
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/** The access token for a request; after a reload (signed in, token not in memory yet) it's fetched first. */
async function currentToken(path: string): Promise<string | null> {
  const memory = sessionStore.getToken();
  if (memory || !sessionStore.hasSession() || NO_REFRESH_PATHS.includes(path)) return memory;
  const result = await refreshAccessToken();
  if (result === 'ok') return sessionStore.getToken();
  // The session was revoked, expired or the account suspended while the page was closed: sign out here too and go
  // to sign-in, instead of staying "signed in" with every request failing.
  if (result === 'rejected') sessionStore.expire();
  return null;
}

async function request<T>(path: string, options: RequestOptions = {}, retried = false): Promise<T> {
  const { params, headers, ...rest } = options;

  let url = `${API_BASE_URL}${path}`;
  if (params) {
    const query = new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, String(v)])
    ).toString();
    if (query) url += `?${query}`;
  }

  const token = await currentToken(path);

  const response = await fetch(url, {
    ...rest,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...CLIENT_HEADERS,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });

  // Expired access token: refresh once and retry. If that fails, the session is over.
  if (response.status === 401 && token && !retried && !NO_REFRESH_PATHS.includes(path)) {
    if ((await refreshAccessToken()) === 'ok') return request<T>(path, options, true);
    sessionStore.expire();
  }

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    try {
      const body = await response.json();
      message = body.message ?? message;
    } catch {
      // response body wasn't JSON — keep the default message
    }
    throw new ApiRequestError(message, response.status);
  }

  // A 204 (common for DELETE) or any empty body has no JSON to parse.
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

// Small helper to simulate network latency for mock services so
// loading states are visible and easy to test during development.
// The test runner sets VITE_MOCK_DELAY_SCALE (see vitest.config.ts) so a full suite doesn't spend minutes waiting on
// simulated latency. It is never set in the real app, where the delays are what you see.
const DELAY_SCALE = Number(import.meta.env.VITE_MOCK_DELAY_SCALE ?? 1);

export function mockDelay<T>(value: T, ms = 500): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms * DELAY_SCALE));
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'POST', body: JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'PUT', body: JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(path: string, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'DELETE' }),
};

/**
 * Reads a Server-Sent Events stream from the backend with the user's access token (EventSource can't send
 * headers). Calls onEvent with each event's name until the stream ends or `signal` aborts. Refreshes an
 * expired token once, like every other request.
 */
export async function readEventStream(path: string, onEvent: (event: string) => void, signal: AbortSignal, retried = false): Promise<void> {
  const token = await currentToken(path);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    credentials: 'include',
    headers: { Accept: 'text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    signal,
  });
  if (response.status === 401 && token && !retried) {
    if ((await refreshAccessToken()) === 'ok') return readEventStream(path, onEvent, signal, true);
    sessionStore.expire();
  }
  if (!response.ok || !response.body) throw new ApiRequestError(`Stream failed with status ${response.status}`, response.status);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const name = block.split('\n').find((line) => line.startsWith('event:'));
      if (name) onEvent(name.slice(6).trim());
    }
  }
}

/** Downloads a file (CSV, PDF) with the user's access token and returns it with the name the server gave it. */
export async function downloadFile(path: string, params: Record<string, string | undefined>, retried = false): Promise<{ blob: Blob; filename: string }> {
  const query = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined)).toString();
  const token = await currentToken(path);
  const response = await fetch(`${API_BASE_URL}${path}${query ? `?${query}` : ''}`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (response.status === 401 && token && !retried) {
    if ((await refreshAccessToken()) === 'ok') return downloadFile(path, params, true);
    sessionStore.expire();
  }
  if (!response.ok) {
    let message = `Download failed with status ${response.status}`;
    try {
      message = ((await response.json()) as { message?: string }).message ?? message;
    } catch {
      // not JSON
    }
    throw new ApiRequestError(message, response.status);
  }
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'matchify-report';
  return { blob: await response.blob(), filename };
}

/** Hands a file to the browser's download manager. */
export function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export { ApiRequestError };

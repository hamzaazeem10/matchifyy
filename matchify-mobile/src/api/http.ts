import * as Device from 'expo-device';
import { API_URL, APP_VERSION } from '@/lib/config';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type Params = Record<string, string | number | boolean | undefined>;

export const OFFLINE = 'You’re offline, or Matchify can’t be reached. Check your connection and try again.';
const SERVER_TROUBLE = 'Something went wrong on our side. Please try again.';

/** A failed request. `message` is always fit to show to the person using the app. */
export class ApiError extends Error {
  constructor(
    /** The HTTP status, or 0 when no answer came back. */
    readonly status: number,
    message: string,
    /** Problems per field, with the API's field names (full_name, email...). */
    readonly fields: Record<string, string> = {},
    /** The answer really came from Matchify's API (not from a Wi-Fi login page or a proxy on the way). */
    readonly fromApi = false,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  get offline() {
    return this.status === 0;
  }
}

export const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : 'Something went wrong. Please try again.');

/** Header values must be plain ASCII, and phones have names like "Ali’s Galaxy". */
const ascii = (s: string) => s.replace(/[^\x20-\x7e]/g, '').replace(/[();]/g, '').trim().slice(0, 60);
/** Shown in "Signed-in devices" (the API reads it in describeDevice). */
export const USER_AGENT = `MatchifyApp/${APP_VERSION} (Android ${ascii(Device.osVersion ?? '?')}; ${ascii(Device.modelName ?? '') || 'Android phone'})`;

interface SendOptions {
  body?: unknown;
  params?: Params;
  token?: string | null;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** One request and its answer. No session handling here: that is client.ts. */
export async function send<T>(method: Method, path: string, { body, params, token, timeoutMs = 15_000, signal }: SendOptions = {}): Promise<T> {
  const query = Object.entries(params ?? {})
    .filter((e): e is [string, string | number | boolean] => e[1] !== undefined && e[1] !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel);

  let status: number;
  let ok: boolean;
  let text: string;
  try {
    const response = await fetch(`${API_URL}${path}${query ? `?${query}` : ''}`, {
      method,
      // The app keeps its own tokens; cookies would only be a second, weaker copy.
      credentials: 'omit',
      headers: {
        Accept: 'application/json',
        'X-Matchify-Client': 'mobile',
        'User-Agent': USER_AGENT,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    ({ status, ok } = response);
    text = await response.text();
  } catch {
    throw new ApiError(0, OFFLINE);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }

  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    // A web page instead of JSON, e.g. a Wi-Fi login page: not our API's answer, whatever the status says.
    throw new ApiError(ok ? 0 : status, ok ? OFFLINE : SERVER_TROUBLE);
  }
  if (ok) return data as T;
  const problem = (data ?? {}) as { message?: unknown; errors?: Record<string, string> };
  const known = typeof problem.message === 'string';
  throw new ApiError(status, known ? (problem.message as string) : SERVER_TROUBLE, problem.errors ?? {}, known);
}

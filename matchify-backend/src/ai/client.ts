import { config } from '../config.js';
import { log } from '../logger.js';

/*
 * The only way the app talks to the AI service. Every call has a short time limit, and after repeated failures the
 * client stops trying for a while (a circuit breaker), so a slow or down AI service never slows a page: callers get
 * `null` and use their rule-based fallback.
 */

const FAILURES_TO_OPEN = 3;
const OPEN_MS = 30_000;
let failures = 0;
let openUntil = 0;

export const aiConfigured = () => Boolean(config.AI_SERVICE_URL);

/** Accepts a full URL or a bare "host:port" (what hosting platforms give for private services). */
export const aiBaseUrl = () => {
  const raw = config.AI_SERVICE_URL.trim().replace(/\/+$/, '');
  return /^https?:\/\//.test(raw) ? raw : `http://${raw}`;
};

export function aiAvailable(): boolean {
  return aiConfigured() && Date.now() >= openUntil;
}

/** For tests. */
export function resetAiClient(): void {
  failures = 0;
  openUntil = 0;
}

export async function aiCall<T>(path: string, body?: unknown, opts: { timeoutMs?: number; method?: 'GET' | 'POST' } = {}): Promise<T | null> {
  if (!aiAvailable()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? config.AI_TIMEOUT_MS);
  try {
    const res = await fetch(`${aiBaseUrl()}${path}`, {
      method: opts.method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { 'Content-Type': 'application/json', ...(config.AI_API_KEY ? { 'X-API-Key': config.AI_API_KEY } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (res.status >= 500 || res.status === 401) throw new Error(`AI service answered ${res.status}`);
    if (!res.ok) {
      // A 4xx is our request's fault, not the service being down: don't trip the breaker.
      log.warn(`[ai] ${path} -> ${res.status}`);
      return null;
    }
    failures = 0;
    return (await res.json()) as T;
  } catch (error) {
    failures += 1;
    if (failures >= FAILURES_TO_OPEN) {
      openUntil = Date.now() + OPEN_MS;
      failures = 0;
      log.warn(`[ai] unavailable (${(error as Error).message}); using fallbacks for ${OPEN_MS / 1000}s`);
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

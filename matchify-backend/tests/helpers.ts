import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';

export const app = createApp();

let counter = 0;
/** Unique email and phone per call, so tests never collide. */
export function uniqueUser(overrides: Partial<Record<'full_name' | 'email' | 'phone' | 'password' | 'role', string>> = {}) {
  counter += 1;
  const n = String(Date.now() % 1_000_000).padStart(6, '0') + String(counter).padStart(3, '0');
  return {
    full_name: 'Hamza Ali Khan',
    email: `hamza.${n}@matchify.test`,
    phone: `0300${n.slice(-7)}`,
    password: 'Strong#Pass1',
    role: 'player',
    ...overrides,
  };
}

/** The raw refresh cookie value from a response, or null. */
export function refreshCookie(res: request.Response): string | null {
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const found = cookies.find((c) => c.startsWith('mf_refresh='));
  return found ? found.split(';')[0]!.slice('mf_refresh='.length) : null;
}

export function cookieHeader(value: string) {
  return `mf_refresh=${value}`;
}

export async function register(body = uniqueUser()) {
  const res = await request(app).post('/api/auth/register').send(body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...body, token: res.body.token as string, user: res.body.user, refresh: refreshCookie(res)! };
}

export { pool, request };

import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config.js';

/*
 * Firebase Cloud Messaging, HTTP v1. Signs in to Google with the service account (a signed assertion exchanged for a
 * one-hour access token) and sends one message per call. Nothing else in the app talks to Firebase.
 */

const serviceAccount = z.object({
  project_id: z.string().min(1),
  client_email: z.string().email(),
  private_key: z.string().includes('PRIVATE KEY'),
  token_uri: z.string().url().default('https://oauth2.googleapis.com/token'),
});
type ServiceAccount = z.infer<typeof serviceAccount>;

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TIMEOUT_MS = 10_000;

export const pushConfigured = () => config.FIREBASE_SERVICE_ACCOUNT.trim() !== '';

/** Reads FIREBASE_SERVICE_ACCOUNT. The error never includes the value: it holds a private key. */
export function readServiceAccount(raw = config.FIREBASE_SERVICE_ACCOUNT): ServiceAccount {
  const text = raw.trim();
  try {
    return serviceAccount.parse(JSON.parse(text.startsWith('{') ? text : Buffer.from(text, 'base64').toString('utf8')));
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT is not a valid service account key (the JSON file from Firebase, as is or base64 encoded).');
  }
}

let cached: { token: string; expiresAt: number } | null = null;

/** For tests, and after Google refuses a token. */
export function forgetAccessToken(): void {
  cached = null;
}

async function accessToken(account: ServiceAccount): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const assertion = jwt.sign({ scope: SCOPE }, account.private_key, {
    algorithm: 'RS256',
    issuer: account.client_email,
    audience: account.token_uri,
    expiresIn: 3600,
  });
  const res = await fetch(account.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Google sign-in for push failed (${res.status}). Check FIREBASE_SERVICE_ACCOUNT.`);
  const body = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return cached.token;
}

export interface PushMessage {
  token: string;
  title: string;
  body: string;
  channelId: string;
  /** Strings only: FCM refuses anything else. */
  data: Record<string, string>;
}

/** sent; gone: the app was uninstalled or the token replaced, so forget it; retry: try again later. */
export type PushResult = 'sent' | 'gone' | 'retry';

export async function sendPush(message: PushMessage): Promise<PushResult> {
  const account = readServiceAccount();
  const res = await fetch(`${config.FCM_BASE_URL}/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken(account)}` },
    body: JSON.stringify({
      message: {
        token: message.token,
        notification: { title: message.title, body: message.body },
        data: message.data,
        android: { priority: 'HIGH', ttl: '3600s', notification: { channel_id: message.channelId } },
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.ok) return 'sent';

  const error = ((await res.json().catch(() => null)) as { error?: { message?: string; details?: { errorCode?: string }[] } } | null)?.error;
  const code = error?.details?.find((d) => d.errorCode)?.errorCode;
  if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH') return 'gone';
  if (res.status === 400 && /registration token/i.test(error?.message ?? '')) return 'gone';
  if (res.status === 401) forgetAccessToken();
  if (res.status === 401 || res.status === 429 || res.status >= 500) return 'retry';
  // Anything else is our mistake (wrong project, bad payload): say so in the log instead of retrying quietly.
  throw new Error(`FCM refused the message (${res.status}${code ? ` ${code}` : ''}): ${error?.message ?? 'no details'}`);
}

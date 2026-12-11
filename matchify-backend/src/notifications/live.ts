import type { Response } from 'express';
import pg from 'pg';
import { config } from '../config.js';
import { sslOptions } from '../db.js';
import { log } from '../logger.js';

/**
 * Pushes "your notifications changed" to a user's open browser tabs.
 *
 * The database trigger on `notifications` runs pg_notify('matchify_notifications', user_id). One dedicated
 * connection LISTENs for it and writes an event to every open stream of that user. The browser then reloads
 * its list through the normal API, so the stream never carries notification content itself.
 */
const CHANNEL = 'matchify_notifications';
const streams = new Map<string, Set<Response>>();
let listener: pg.Client | null = null;
let connecting: Promise<void> | null = null;
let retry: NodeJS.Timeout | null = null;

function send(res: Response, event: string, data: string) {
  res.write(`event: ${event}\ndata: ${data}\n\n`);
}

function deliver(userId: string) {
  for (const res of streams.get(userId) ?? []) send(res, 'notification', '{}');
}

async function connect(): Promise<void> {
  const client = new pg.Client({ connectionString: config.DATABASE_URL, ssl: sslOptions() });
  client.on('notification', (msg) => {
    if (msg.channel === CHANNEL && msg.payload) deliver(msg.payload);
  });
  client.on('error', (error) => {
    log.warn('[live] listener lost its connection:', { error: error.message });
    void client.end().catch(() => undefined);
    if (listener === client) listener = null;
    scheduleReconnect();
  });
  await client.connect();
  await client.query(`LISTEN ${CHANNEL}`);
  listener = client;
}

function scheduleReconnect() {
  if (retry || streams.size === 0) return;
  retry = setTimeout(() => {
    retry = null;
    void ensureListening();
  }, 5_000);
  retry.unref();
}

/** Starts the listener on the first open stream; streams also poll as a fallback, so a failure here is not fatal. */
export async function ensureListening(): Promise<void> {
  if (listener) return;
  connecting ??= connect()
    .catch((error: Error) => {
      log.warn('[live] could not listen for notifications:', { error: error.message });
      scheduleReconnect();
    })
    .finally(() => {
      connecting = null;
    });
  return connecting;
}

/** Open streams one user may hold (tabs, devices); opening another closes their oldest. */
export const MAX_STREAMS_PER_USER = 5;

/**
 * Registers an open SSE response for a user until the browser disconnects.
 * The session is only checked when the stream opens, so a stream ends when that access token would have expired: the
 * browser reconnects with a fresh token, and a signed-out, suspended or revoked session stops getting events.
 */
export function addStream(userId: string, res: Response, maxAgeMs = config.accessTokenTtlSeconds * 1000) {
  let set = streams.get(userId);
  if (!set) {
    set = new Set();
    streams.set(userId, set);
  }
  // Insertion order: the first one is the oldest.
  while (set.size >= MAX_STREAMS_PER_USER) {
    const oldest = set.values().next().value!;
    set.delete(oldest);
    oldest.end();
  }
  set.add(res);
  // A comment line every 25 s keeps proxies from closing an idle connection.
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
  heartbeat.unref();
  const expiry = setTimeout(() => res.end(), maxAgeMs);
  expiry.unref();
  res.on('close', () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    set!.delete(res);
    if (set!.size === 0 && streams.get(userId) === set) streams.delete(userId);
  });
  send(res, 'ready', '{}');
}

/** For tests: how many streams a user has open. */
export function openStreams(userId: string): number {
  return streams.get(userId)?.size ?? 0;
}

/** For tests and shutdown. */
export async function stopListening() {
  if (retry) clearTimeout(retry);
  retry = null;
  for (const set of streams.values()) for (const res of set) res.end();
  streams.clear();
  const client = listener;
  listener = null;
  if (client) await client.end().catch(() => undefined);
}

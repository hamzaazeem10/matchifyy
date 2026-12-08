import type { Response } from 'express';
import pg from 'pg';
import { config } from '../config.js';
import { sslOptions } from '../db.js';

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
    console.warn('[live] listener lost its connection:', error.message);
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
      console.warn('[live] could not listen for notifications:', error.message);
      scheduleReconnect();
    })
    .finally(() => {
      connecting = null;
    });
  return connecting;
}

/** Registers an open SSE response for a user until the browser disconnects. */
export function addStream(userId: string, res: Response) {
  let set = streams.get(userId);
  if (!set) {
    set = new Set();
    streams.set(userId, set);
  }
  set.add(res);
  // A comment line every 25 s keeps proxies from closing an idle connection.
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
  heartbeat.unref();
  res.on('close', () => {
    clearInterval(heartbeat);
    set!.delete(res);
    if (set!.size === 0) streams.delete(userId);
  });
  send(res, 'ready', '{}');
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

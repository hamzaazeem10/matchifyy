/*
 * Structured logging without a dependency. Production writes one JSON object per line (what Render, Docker and log
 * services index); development writes a short readable line. Tests stay quiet unless something fails.
 *
 * Every request gets an id (X-Request-Id: the incoming one when it looks safe, else a new one). It is echoed in the
 * response header and in 500 responses, so a user can quote it and the matching log line can be found.
 * Never pass secrets, tokens, passwords or full request bodies in `fields`.
 */
import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { config } from './config.js';

type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = (): number => ORDER[(process.env.LOG_LEVEL as Level) ?? (config.NODE_ENV === 'test' ? 'warn' : 'info')] ?? ORDER.info;

function serialise(value: unknown): unknown {
  if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack };
  return value;
}

function write(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  if (ORDER[level] < threshold()) return;
  const clean = Object.fromEntries(
    Object.entries(fields)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, serialise(v)]),
  );
  const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  if (config.isProduction) {
    out(JSON.stringify({ time: new Date().toISOString(), level, msg, ...clean }));
  } else {
    const extra = Object.entries(clean)
      .filter(([k]) => k !== 'error')
      .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join(' ');
    out(`[${level}] ${msg}${extra ? ` ${extra}` : ''}`);
    if (clean.error && typeof clean.error === 'object') out((clean.error as { stack?: string }).stack ?? clean.error);
  }
}

export const log = {
  debug: (msg: string, fields?: Record<string, unknown>) => write('debug', msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => write('info', msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => write('warn', msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => write('error', msg, fields),
};

declare module 'express-serve-static-core' {
  interface Request {
    id?: string;
  }
}

const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** Gives each request an id and logs it when it finishes (method, path without the query, status, time, user). */
export const requestLogger: RequestHandler = (req, res, next) => {
  const incoming = req.get('x-request-id');
  req.id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', req.id);
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/api/health') return; // uptime checks would drown everything else
    const ms = Number((process.hrtime.bigint() - started) / 1_000_000n);
    const fields = { requestId: req.id, method: req.method, path: req.path, status: res.statusCode, ms, userId: req.auth?.userId };
    if (res.statusCode >= 500) log.error('request failed', fields);
    else if (ms > 2000) log.warn('slow request', fields);
    else log.info('request', fields);
  });
  next();
};

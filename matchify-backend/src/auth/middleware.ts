import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { config } from '../config.js';
import { pool } from '../db.js';
import { forbidden, unauthorized } from '../errors.js';
import { primaryRole, type RoleName } from './roles.js';
import { touchSession } from './store.js';
import { verifyAccessToken } from './tokens.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  role: RoleName;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

export const SESSION_ENDED = 'Your session has ended. Please sign in again.';

/**
 * Accepts `Authorization: Bearer <access token>`. Besides the signature and expiry, it checks
 * on every request that the session has not been revoked and the account is still active,
 * so signing out, password changes and suspensions take effect immediately.
 * The role comes from the database, never from the token, so a role change applies at once.
 */
export const requireAuth: RequestHandler = async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return next(unauthorized());

  const claims = verifyAccessToken(match[1]!.trim());
  if (!claims) return next(unauthorized(SESSION_ENDED));

  const { rows } = await pool.query<{ is_active: boolean; role_names: string[] }>(
    `SELECT u.is_active,
            coalesce(array_agg(r.role_name) FILTER (WHERE r.role_name IS NOT NULL), '{}') AS role_names
       FROM users u
       JOIN user_sessions s ON s.user_id = u.user_id AND s.session_id = $2
                           AND s.revoked_at IS NULL AND s.expires_at > now()
       LEFT JOIN user_roles ur ON ur.user_id = u.user_id
       LEFT JOIN roles r ON r.role_id = ur.role_id
      WHERE u.user_id = $1
      GROUP BY u.user_id, u.is_active`,
    [claims.sub, claims.sid],
  );
  const row = rows[0];
  if (!row || !row.is_active) return next(unauthorized(SESSION_ENDED));

  req.auth = { userId: claims.sub, sessionId: claims.sid, role: primaryRole(row.role_names) };
  void touchSession(claims.sid).catch(() => undefined);
  next();
};

/**
 * For public endpoints that add personal details when someone is signed in (e.g. "can I review this?").
 * A missing, expired or revoked token simply means "anonymous" here; it never fails the request.
 */
export const optionalAuth: RequestHandler = (req, res, next) => {
  if (!req.get('authorization')) return next();
  // Returned so a database error still reaches the error handler.
  return requireAuth(req, res, (error?: unknown) => {
    if (error) req.auth = undefined;
    next();
  });
};

/** Allows only the listed roles. Must run after requireAuth. */
export function requireRole(...allowed: RoleName[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) return next(unauthorized());
    if (!allowed.includes(req.auth.role)) return next(forbidden());
    next();
  };
}

export const EMAIL_NOT_VERIFIED = 'Please confirm your email address first. Check your inbox, or ask for a new link from your profile.';

/**
 * With EMAIL_VERIFICATION_REQUIRED=on, actions that commit money or list a venue need a confirmed email address.
 * Off by default, so turning verification on later never locks existing accounts out mid-way. Runs after requireAuth.
 */
export const requireVerifiedEmail: RequestHandler = async (req, _res, next) => {
  if (!config.EMAIL_VERIFICATION_REQUIRED) return next();
  if (!req.auth) return next(unauthorized());
  const { rows } = await pool.query<{ email_verified: boolean }>('SELECT email_verified FROM users WHERE user_id = $1', [req.auth.userId]);
  if (!rows[0]?.email_verified) return next(forbidden(EMAIL_NOT_VERIFIED));
  next();
};

/** For handlers that run after requireAuth. */
export function authOf(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

import { Router, type CookieOptions, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, conflict, forbidden, HttpError, notFound, unauthorized } from '../errors.js';
import { mailer } from '../mail.js';
import { emailField, fullNameField, passwordInput, pkMobileField } from '../validation.js';
import { authOf, requireAuth, SESSION_ENDED } from './middleware.js';
import { hashPassword, passwordProblem, verifyPassword } from './passwords.js';
import { rolesForRegistration } from './roles.js';
import {
  createSession,
  findUserByEmail,
  findUserById,
  fullName,
  listActiveSessions,
  revokeAllSessions,
  revokeSession,
  revokeSessionByHash,
  roleIds,
  rotateSession,
  splitName,
  toAuthUser,
  type UserRow,
} from './store.js';
import { randomToken, sha256, signAccessToken } from './tokens.js';

export const authRouter = Router();

const INVALID_LOGIN = 'Invalid email or password. Please check your details and try again.';
const INACTIVE_ACCOUNT = 'This account has been suspended or deactivated. Please contact Matchify support.';

/** Brute-force protection for endpoints that take a password or send email. */
const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => !config.RATE_LIMIT,
  handler: (_req, res) => {
    res.status(429).json({ message: 'Too many attempts. Please wait a few minutes and try again.' });
  },
});

/**
 * Per account, whatever the IP: after 10 wrong passwords in 15 minutes, that email is paused, so an attacker spreading
 * guesses over many addresses can't brute-force one account. Successful sign-ins don't count.
 */
const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: false,
  legacyHeaders: false,
  skip: () => !config.RATE_LIMIT,
  keyGenerator: (req) => `account:${String((req.body as { email?: unknown } | undefined)?.email ?? '').trim().toLowerCase()}`,
  handler: (_req, res) => {
    res.status(429).json({ message: 'Too many wrong passwords for this account. Wait 15 minutes, or reset your password.' });
  },
});

const strongPassword = z.string().superRefine((value, ctx) => {
  const problem = passwordProblem(value);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

function refreshCookieOptions(maxAgeMs?: number): CookieOptions {
  return {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: config.refreshCookiePath,
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  };
}

/** Creates a session row and returns the access token; the refresh token goes in an httpOnly cookie. */
async function startSession(req: Request, res: Response, user: UserRow, remember: boolean, db: Queryable = pool) {
  const refreshToken = randomToken();
  const ttlMs = remember ? config.sessionTtlMs.remember : config.sessionTtlMs.standard;
  const session = await createSession(
    { userId: user.user_id, tokenHash: sha256(refreshToken), userAgent: req.get('user-agent'), ip: req.ip, ttlMs },
    db,
  );
  // Without "remember me" the cookie ends with the browser session; the server-side expiry still applies.
  res.cookie(config.refreshCookieName, refreshToken, refreshCookieOptions(remember ? ttlMs : undefined));
  return { token: signAccessToken({ sub: user.user_id, sid: session.session_id }), user: toAuthUser(user) };
}

function clearRefreshCookie(res: Response) {
  res.clearCookie(config.refreshCookieName, refreshCookieOptions());
}

/** Phone numbers may be stored in older formats (0300...), so compare on the last 10 digits. */
async function phoneTaken(phone: string, exceptUserId: string | null, db: Queryable = pool): Promise<boolean> {
  const { rowCount } = await db.query(
    `SELECT 1 FROM users
      WHERE phone IS NOT NULL
        AND right(regexp_replace(phone, '\\D', '', 'g'), 10) = right($1, 10)
        AND ($2::bigint IS NULL OR user_id <> $2::bigint)`,
    [phone, exceptUserId],
  );
  return (rowCount ?? 0) > 0;
}

// ------------------------------------------------------------------ register
const registerBody = z.object({
  full_name: fullNameField,
  email: emailField,
  phone: pkMobileField,
  password: strongPassword,
  role: z.enum(['player', 'team_captain', 'ground_owner'], { error: 'Choose how you will use Matchify.' }),
  remember: z.boolean().optional(),
});

authRouter.post('/register', sensitiveLimiter, async (req, res) => {
  const body = registerBody.parse(req.body);
  const passwordHash = await hashPassword(body.password);
  const { first, last } = splitName(body.full_name);

  const session = await withTransaction(async (db) => {
    if (await findUserByEmail(body.email, db)) {
      throw conflict('An account with this email already exists. Try signing in instead.');
    }
    if (await phoneTaken(body.phone, null, db)) {
      throw conflict('An account with this mobile number already exists.');
    }
    const ids = await roleIds(rolesForRegistration(body.role), db);
    const { rows } = await db.query<{ user_id: string }>(
      `INSERT INTO users (first_name, last_name, email, phone, password_hash)
       VALUES ($1, $2, $3, $4, $5) RETURNING user_id`,
      [first, last, body.email, body.phone, passwordHash],
    );
    const userId = rows[0]!.user_id;
    await db.query(
      'INSERT INTO user_roles (user_id, role_id) SELECT $1, unnest($2::smallint[]) ON CONFLICT DO NOTHING',
      [userId, ids],
    );
    const user = (await findUserById(userId, db))!;
    return startSession(req, res, user, body.remember ?? true, db);
  });

  res.status(201).json(session);
});

// ------------------------------------------------------------------ login
const loginBody = z.object({
  email: emailField,
  password: passwordInput,
  remember: z.boolean().optional(),
});

authRouter.post('/login', sensitiveLimiter, accountLimiter, async (req, res) => {
  const body = loginBody.parse(req.body);
  const user = await findUserByEmail(body.email);
  const valid = await verifyPassword(body.password, user?.password_hash);
  if (!user || !valid) throw unauthorized(INVALID_LOGIN);
  // Reveal the account state only to someone who knows the password.
  if (!user.is_active) {
    if (user.suspended_at) {
      throw forbidden(`This account has been suspended${user.suspension_reason ? `: ${user.suspension_reason.replace(/[.\s]+$/, '')}` : ''}. Please contact Matchify support.`);
    }
    throw forbidden(INACTIVE_ACCOUNT);
  }

  res.json(await startSession(req, res, user, body.remember ?? false));
});

// ------------------------------------------------------------------ refresh / logout / me
authRouter.post('/refresh', async (req, res) => {
  const presented: unknown = req.cookies?.[config.refreshCookieName];
  if (typeof presented !== 'string' || !presented) throw unauthorized(SESSION_ENDED);

  const nextToken = randomToken();
  const session = await rotateSession(sha256(presented), sha256(nextToken));
  const user = session ? await findUserById(session.user_id) : null;
  if (!session || !user || !user.is_active) {
    clearRefreshCookie(res);
    throw unauthorized(SESSION_ENDED);
  }

  const remainingMs = session.expires_at.getTime() - Date.now();
  // Keep the cookie's lifetime consistent with how it was first issued.
  const persistent = remainingMs > config.sessionTtlMs.standard;
  res.cookie(config.refreshCookieName, nextToken, refreshCookieOptions(persistent ? remainingMs : undefined));
  res.json({ token: signAccessToken({ sub: user.user_id, sid: session.session_id }), user: toAuthUser(user) });
});

authRouter.post('/logout', async (req, res) => {
  const presented: unknown = req.cookies?.[config.refreshCookieName];
  if (typeof presented === 'string' && presented) await revokeSessionByHash(sha256(presented));
  clearRefreshCookie(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await findUserById(authOf(req).userId);
  if (!user) throw unauthorized(SESSION_ENDED);
  res.json(toAuthUser(user));
});

// ------------------------------------------------------------------ password reset
const RESET_SENT = "If an account exists for that email, we've sent instructions to reset the password.";

authRouter.post('/forgot-password', sensitiveLimiter, async (req, res) => {
  const { email } = z.object({ email: emailField }).parse(req.body);
  const user = await findUserByEmail(email);

  if (user && user.is_active) {
    const token = randomToken();
    await pool.query(
      `UPDATE users SET password_reset_token_hash = $2,
                        password_reset_expires = now() + ($3 || ' minutes')::interval
        WHERE user_id = $1`,
      [user.user_id, sha256(token), String(config.passwordResetTtlMinutes)],
    );
    const link = `${config.APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
    await mailer.sendPasswordReset(user.email, fullName(user), link).catch((error) => {
      console.error('[mail] password reset email failed', error);
    });
  }
  // Same answer either way, so the form cannot be used to discover which emails have accounts.
  res.json({ message: RESET_SENT });
});

const resetBody = z.object({
  token: z.string({ error: 'This reset link is invalid.' }).min(10, 'This reset link is invalid.').max(200),
  newPassword: strongPassword,
});

authRouter.post('/reset-password', sensitiveLimiter, async (req, res) => {
  const body = resetBody.parse(req.body);
  const passwordHash = await hashPassword(body.newPassword);

  await withTransaction(async (db) => {
    const { rows } = await db.query<{ user_id: string }>(
      `UPDATE users
          SET password_hash = $2, password_reset_token_hash = NULL, password_reset_expires = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE password_reset_token_hash = $1 AND password_reset_expires > now() AND is_active
        RETURNING user_id`,
      [sha256(body.token), passwordHash],
    );
    const userId = rows[0]?.user_id;
    if (!userId) throw badRequest('This reset link is invalid or has expired. Request a new one.');
    // Anyone signed in with the old password is signed out.
    await revokeAllSessions(userId, null, db);
  });

  res.json({ message: 'Your password has been updated. Sign in with your new password.' });
});

// ------------------------------------------------------------------ change password
const changeBody = z.object({
  current_password: passwordInput,
  new_password: strongPassword,
});

authRouter.post('/change-password', requireAuth, sensitiveLimiter, async (req, res) => {
  const auth = authOf(req);
  const body = changeBody.parse(req.body);
  const user = await findUserById(auth.userId);
  if (!user) throw unauthorized(SESSION_ENDED);
  if (!(await verifyPassword(body.current_password, user.password_hash))) {
    throw new HttpError(400, 'Your current password is incorrect.', { current_password: 'Your current password is incorrect.' });
  }
  if (body.new_password === body.current_password) {
    throw badRequest('Your new password must be different from your current one.');
  }
  const passwordHash = await hashPassword(body.new_password);
  await withTransaction(async (db) => {
    await db.query('UPDATE users SET password_hash = $2, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1', [auth.userId, passwordHash]);
    // Other devices are signed out; this one stays signed in.
    await revokeAllSessions(auth.userId, auth.sessionId, db);
  });
  res.json({ success: true });
});

// ------------------------------------------------------------------ sessions
function describeDevice(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /OPR\//.test(userAgent)
      ? 'Opera'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Chrome\//.test(userAgent)
          ? 'Chrome'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : 'Browser';
  const os = /Android/.test(userAgent)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(userAgent)
      ? 'iOS'
      : /Windows/.test(userAgent)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : null;
  return os ? `${browser} on ${os}` : browser;
}

authRouter.get('/sessions', requireAuth, async (req, res) => {
  const auth = authOf(req);
  const sessions = await listActiveSessions(auth.userId);
  res.json(
    sessions.map((s) => ({
      id: s.session_id,
      device: describeDevice(s.user_agent),
      location: s.ip_address ?? 'Unknown location',
      lastActiveAt: s.last_used_at.toISOString(),
      current: s.session_id === auth.sessionId,
    })),
  );
});

authRouter.delete('/sessions/:sessionId', requireAuth, async (req, res) => {
  const auth = authOf(req);
  const { sessionId } = z.object({ sessionId: z.string().uuid('That session has already ended.') }).parse(req.params);
  if (sessionId === auth.sessionId) throw badRequest('This is the device you’re using. Use “Sign out” instead.');
  if (!(await revokeSession(sessionId, auth.userId))) throw notFound('That session has already ended.');
  res.json({ success: true });
});

authRouter.post('/sessions/revoke-others', requireAuth, async (req, res) => {
  const auth = authOf(req);
  res.json({ revoked: await revokeAllSessions(auth.userId, auth.sessionId) });
});

export { phoneTaken };

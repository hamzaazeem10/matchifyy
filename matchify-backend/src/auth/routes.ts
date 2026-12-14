import { Router, type CookieOptions, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, conflict, forbidden, HttpError, notFound, unauthorized } from '../errors.js';
import { mailer } from '../mail.js';
import { emailField, fullNameField, newAccountEmailField, passwordInput, pkMobileField } from '../validation.js';
import { allowedEmailDomains, emailDomainProblem } from './emailDomains.js';
import { googleClientId, verifyGoogleCredential } from './google.js';
import { authOf, requireAuth, SESSION_ENDED } from './middleware.js';
import { hashPassword, passwordProblem, verifyPassword } from './passwords.js';
import { rolesForRegistration } from './roles.js';
import {
  checkRotatedToken,
  createSession,
  findSessionByHash,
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
  type SessionRow,
  type UserRow,
} from './store.js';
import { nextMobileToken, randomToken, sha256, signAccessToken } from './tokens.js';
import { log } from '../logger.js';
import { limiterStore } from '../rateLimitStore.js';

export const authRouter = Router();

const INVALID_LOGIN = 'Invalid email or password. Please check your details and try again.';
const INACTIVE_ACCOUNT = 'This account has been suspended or deactivated. Please contact Matchify support.';

/** Brute-force protection for endpoints that take a password or send email. */
const sensitiveLimiter = rateLimit({
  store: limiterStore('sensitive'),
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
  store: limiterStore('account'),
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

/** Per address, whatever the IP: at most 3 reset or verification emails to one inbox in 15 minutes. */
const emailSendLimiter = rateLimit({
  store: limiterStore('emailSend'),
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: false,
  legacyHeaders: false,
  skip: () => !config.RATE_LIMIT,
  keyGenerator: (req) => `mail:${req.auth?.userId ?? String((req.body as { email?: unknown } | undefined)?.email ?? '').trim().toLowerCase()}`,
  handler: (_req, res) => {
    res.status(429).json({ message: 'We’ve just sent you an email. Please wait a few minutes before asking for another.' });
  },
});

const strongPassword = z.string().superRefine((value, ctx) => {
  const problem = passwordProblem(value);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

function refreshCookieOptions(maxAgeMs?: number): CookieOptions {
  return {
    httpOnly: true,
    // SameSite=None (frontend on another site) is only allowed with Secure; config refuses it outside production.
    secure: config.isProduction || config.COOKIE_SAMESITE === 'none',
    sameSite: config.COOKIE_SAMESITE,
    path: config.refreshCookiePath,
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  };
}

/**
 * Which Matchify client is calling. The website keeps its refresh token in an httpOnly cookie. The Android app has no
 * use for cookies: it gets the token in the response body and keeps it in the phone's Keystore-backed storage.
 * The two never mix. A request saying "mobile" is never answered from the cookie, so a script injected into the
 * website can't use that header to read the cookie's token.
 */
export const CLIENT_HEADER = 'x-matchify-client';
const isMobile = (req: Request) => req.get(CLIENT_HEADER) === 'mobile';

/** Creates a session row and returns the access token; the refresh token goes in an httpOnly cookie (web) or the body (app). */
async function startSession(req: Request, res: Response, user: UserRow, remember: boolean, db: Queryable = pool) {
  const refreshToken = randomToken();
  const ttlMs = remember ? config.sessionTtlMs.remember : config.sessionTtlMs.standard;
  const session = await createSession(
    { userId: user.user_id, tokenHash: sha256(refreshToken), userAgent: req.get('user-agent'), ip: req.ip, ttlMs },
    db,
  );
  const body = { token: signAccessToken({ sub: user.user_id, sid: session.session_id }), user: toAuthUser(user) };
  if (isMobile(req)) return { ...body, refresh_token: refreshToken };
  // Without "remember me" the cookie ends with the browser session; the server-side expiry still applies.
  res.cookie(config.refreshCookieName, refreshToken, refreshCookieOptions(remember ? ttlMs : undefined));
  return body;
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

// ------------------------------------------------------------------ email verification helpers
/** Stores a fresh single-use verification token (hashed) and returns the link to email. */
async function newVerificationLink(userId: string, db: Queryable = pool): Promise<string> {
  const token = randomToken();
  await db.query(
    `UPDATE users SET email_verify_token_hash = $2, email_verify_expires = now() + ($3 || ' hours')::interval WHERE user_id = $1`,
    [userId, sha256(token), String(config.emailVerifyTtlHours)],
  );
  return `${config.APP_URL}/verify-email?token=${encodeURIComponent(token)}`;
}

/** Never awaited by the request: a slow or failing mail server must not delay or fail sign-up. */
function sendVerification(to: string, name: string, link: string): void {
  void mailer
    .send(
      to,
      'Confirm your Matchify email',
      `Hi ${name},\n\nPlease confirm this is your email address:\n\n${link}\n\nThe link works once and expires in ${config.emailVerifyTtlHours} hours. If you didn't create a Matchify account, ignore this email.`,
    )
    .catch((error) => log.error('[mail] verification email failed', { error }));
}

/** GET /auth/email-domains — the approved providers, so the sign-up form checks exactly what the server checks. */
authRouter.get('/email-domains', (_req, res) => {
  res.json({ domains: allowedEmailDomains() });
});

// ------------------------------------------------------------------ register
const registerBody = z.object({
  full_name: fullNameField,
  email: newAccountEmailField,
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
    const link = await newVerificationLink(userId, db);
    return { session: await startSession(req, res, user, body.remember ?? true, db), user, link };
  });

  sendVerification(session.user.email, fullName(session.user), session.link);
  res.status(201).json(session.session);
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

// ------------------------------------------------------------------ Sign in with Google
/** Which sign-in providers are switched on, so the web app shows only the buttons that work. */
authRouter.get('/providers', (_req, res) => {
  const clientId = googleClientId();
  res.json({ google: clientId ? { clientId } : null });
});

/** Marks an account created through Google: bcrypt never matches it, so a password sign-in can't succeed. */
export const NO_PASSWORD = '!google-sign-in';

const googleBody = z
  .object({
    credential: z.string({ error: 'Google sign-in failed. Please try again.' }).min(20, 'Google sign-in failed. Please try again.').max(4096),
    role: z.enum(['player', 'team_captain', 'ground_owner'], { error: 'Choose how you will use Matchify.' }).optional(),
    phone: pkMobileField.optional(),
    full_name: fullNameField.optional(),
    remember: z.boolean().optional(),
  })
  .strict();

function assertCanSignIn(user: UserRow): void {
  if (user.is_active) return;
  if (user.suspended_at) {
    throw forbidden(`This account has been suspended${user.suspension_reason ? `: ${user.suspension_reason.replace(/[.\s]+$/, '')}` : ''}. Please contact Matchify support.`);
  }
  throw forbidden(INACTIVE_ACCOUNT);
}

/** A usable display name from Google's profile (the form's own name wins when the player edits it). */
function nameFrom(profileName: string, email: string): string {
  const parsed = fullNameField.safeParse(profileName);
  if (parsed.success) return parsed.data;
  const fallback = fullNameField.safeParse(email.split('@')[0]!.replace(/[._\d-]+/g, ' '));
  return fallback.success ? fallback.data : 'Matchify Player';
}

/**
 * POST /auth/google — `credential` is the ID token from Google's button.
 *   Existing account (by Google id, or by the same email, which is then linked): signs in.
 *   New account without `role` and `phone`: 200 { needsSignup, email, full_name } so the app can ask for them.
 *   New account with them: creates it (email already verified by Google) and signs in (201).
 */
authRouter.post('/google', sensitiveLimiter, async (req, res) => {
  if (!googleClientId()) throw new HttpError(503, 'Google sign-in isn’t set up on this server yet. Please use your email and password.');
  const body = googleBody.parse(req.body);
  const profile = await verifyGoogleCredential(body.credential);
  if (!profile) throw unauthorized('We couldn’t confirm your Google account. Please try again.');

  const result = await withTransaction(async (db) => {
    const { rows: bySub } = await db.query<{ user_id: string }>('SELECT user_id FROM users WHERE google_sub = $1', [profile.sub]);
    let user = bySub[0] ? await findUserById(bySub[0].user_id, db) : await findUserByEmail(profile.email, db);

    if (user) {
      const { rows } = await db.query<{ google_sub: string | null }>('SELECT google_sub FROM users WHERE user_id = $1 FOR UPDATE', [user.user_id]);
      const linked = rows[0]?.google_sub ?? null;
      if (linked && linked !== profile.sub) {
        throw conflict('This email is linked to a different Google account. Sign in with that account, or use your password.');
      }
      assertCanSignIn(user);
      if (!linked && !profile.emailAuthoritative) {
        // Found by email only, and Google doesn't control this address: linking would let anyone who adds this
        // address to a Google account take over the Matchify account. The owner signs in with their password instead.
        throw conflict('An account with this email already exists. Sign in with your email and password (or reset your password). Google can be linked automatically only for Gmail and Google Workspace addresses.');
      }
      if (!linked) {
        // Google has verified the address, so linking proves ownership the same way our verification email would.
        // If the address was never verified here, whoever registered it may not own it (an attacker can sign up with
        // someone else's email first, then wait for them to use Google). Their password and sessions are then dropped,
        // so only the real owner, signing in with Google now, keeps access; they can set a password by resetting it.
        const unverified = !user.email_verified;
        await db.query(
          `UPDATE users SET google_sub = $2, email_verified = true, email_verify_token_hash = NULL, email_verify_expires = NULL,
                            password_hash = CASE WHEN $4 THEN $5 ELSE password_hash END,
                            profile_picture = coalesce(profile_picture, $3), updated_at = CURRENT_TIMESTAMP
            WHERE user_id = $1`,
          [user.user_id, profile.sub, profile.picture ?? null, unverified, NO_PASSWORD],
        );
        if (unverified) await revokeAllSessions(user.user_id, null, db);
        user = (await findUserById(user.user_id, db))!;
      }
      return { status: 200, session: await startSession(req, res, user, body.remember ?? true, db) };
    }

    // No account yet: the app asks how they'll use Matchify and for a mobile number, then sends the same token again.
    const domainProblem = emailDomainProblem(profile.email);
    if (domainProblem) throw new HttpError(422, domainProblem, { email: domainProblem });
    if (!body.role || !body.phone) {
      return { status: 200, needsSignup: { needsSignup: true, email: profile.email, full_name: nameFrom(profile.name, profile.email) } };
    }
    if (await phoneTaken(body.phone, null, db)) {
      throw new HttpError(409, 'An account with this mobile number already exists.', { phone: 'This number is already registered.' });
    }
    const { first, last } = splitName(body.full_name ?? nameFrom(profile.name, profile.email));
    const ids = await roleIds(rolesForRegistration(body.role), db);
    const { rows } = await db.query<{ user_id: string }>(
      `INSERT INTO users (first_name, last_name, email, phone, password_hash, google_sub, email_verified, profile_picture)
       VALUES ($1, $2, $3, $4, $5, $6, true, $7) RETURNING user_id`,
      [first, last, profile.email, body.phone, NO_PASSWORD, profile.sub, profile.picture ?? null],
    );
    const userId = rows[0]!.user_id;
    await db.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, unnest($2::smallint[]) ON CONFLICT DO NOTHING', [userId, ids]);
    const created = (await findUserById(userId, db))!;
    return { status: 201, session: await startSession(req, res, created, body.remember ?? true, db) };
  });

  if ('needsSignup' in result) {
    res.json(result.needsSignup);
    return;
  }
  res.status(result.status).json(result.session);
});

// ------------------------------------------------------------------ refresh / logout / me
/**
 * The only endpoints that act on the cookie alone. A custom header can't be added by another site's form or link, and
 * a cross-origin script sending it must first pass the CORS allow-list, so this stops CSRF even with SameSite=None.
 */
function requireClientHeader(req: Request): void {
  if (req.get(CLIENT_HEADER) !== 'web') throw forbidden('This request must come from the Matchify app.');
}

const mobileRefreshBody = z.object({ refresh_token: z.string({ error: SESSION_ENDED }).min(10, SESSION_ENDED).max(200) });

/** The app's refresh: token in, next token out. Asking again with the same token soon after gives the same answer. */
async function refreshMobile(req: Request, res: Response) {
  const parsed = mobileRefreshBody.safeParse(req.body);
  if (!parsed.success) throw unauthorized(SESSION_ENDED);
  const presented = parsed.data.refresh_token;
  const next = nextMobileToken(presented);
  let session: SessionRow | null = await rotateSession(sha256(presented), sha256(next));
  if (!session && (await checkRotatedToken(sha256(presented), config.mobileRefreshReuseGraceMs)) === 'concurrent') {
    // The answer to an earlier refresh was lost. Null if the session has moved on since: that copy is an old one.
    session = await findSessionByHash(sha256(next));
  }
  const user = session ? await findUserById(session.user_id) : null;
  if (!session || !user || !user.is_active) throw unauthorized(SESSION_ENDED);
  res.json({ token: signAccessToken({ sub: user.user_id, sid: session.session_id }), user: toAuthUser(user), refresh_token: next });
}

authRouter.post('/refresh', async (req, res) => {
  if (isMobile(req)) return refreshMobile(req, res);
  requireClientHeader(req);
  const presented: unknown = req.cookies?.[config.refreshCookieName];
  if (typeof presented !== 'string' || !presented) throw unauthorized(SESSION_ENDED);

  const nextToken = randomToken();
  const session = await rotateSession(sha256(presented), sha256(nextToken));
  if (!session) {
    const reuse = await checkRotatedToken(sha256(presented), config.refreshReuseGraceMs);
    // Another tab of the same browser refreshed a moment ago: its new cookie is already set, so don't clear it.
    if (reuse === 'concurrent') throw new HttpError(409, 'Your session was just refreshed. Please try again.', undefined);
  }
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
  if (isMobile(req)) {
    const parsed = mobileRefreshBody.safeParse(req.body);
    if (parsed.success) {
      const token = parsed.data.refresh_token;
      await revokeSessionByHash(sha256(token));
      // The app may hold the token before last if the answer to its final refresh got lost: that session ends too.
      await revokeSessionByHash(sha256(nextMobileToken(token)));
    }
    res.status(204).end();
    return;
  }
  requireClientHeader(req);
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

authRouter.post('/forgot-password', sensitiveLimiter, emailSendLimiter, async (req, res) => {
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
    // Not awaited: waiting only when the account exists would reveal which emails have accounts by response time.
    void mailer.sendPasswordReset(user.email, fullName(user), link).catch((error) => {
      log.error('[mail] password reset email failed', { error });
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
          SET password_hash = $2, password_reset_token_hash = NULL, password_reset_expires = NULL, updated_at = CURRENT_TIMESTAMP,
              -- following the emailed link proves the address is theirs
              email_verified = true, email_verify_token_hash = NULL, email_verify_expires = NULL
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

// ------------------------------------------------------------------ email verification
const verifyBody = z.object({ token: z.string({ error: 'This verification link is invalid.' }).min(10, 'This verification link is invalid.').max(200) });

/** POST /auth/verify-email — single use: the token is cleared as the address is marked verified. */
authRouter.post('/verify-email', sensitiveLimiter, async (req, res) => {
  const { token } = verifyBody.parse(req.body);
  const { rows } = await pool.query<{ user_id: string }>(
    `UPDATE users SET email_verified = true, email_verify_token_hash = NULL, email_verify_expires = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE email_verify_token_hash = $1 AND email_verify_expires > now() AND is_active
      RETURNING user_id`,
    [sha256(token)],
  );
  if (!rows[0]) throw badRequest('This verification link is invalid or has expired. Sign in and ask for a new one.');
  res.json({ message: 'Your email is confirmed. Thank you!' });
});

/** POST /auth/resend-verification — for the signed-in user only (no address can be typed in, so nothing to probe). */
authRouter.post('/resend-verification', requireAuth, emailSendLimiter, async (req, res) => {
  const user = await findUserById(authOf(req).userId);
  if (!user) throw unauthorized(SESSION_ENDED);
  if (user.email_verified) {
    res.json({ message: 'Your email is already confirmed.', alreadyVerified: true });
    return;
  }
  sendVerification(user.email, fullName(user), await newVerificationLink(user.user_id));
  res.json({ message: `We’ve sent a new confirmation link to ${user.email}.`, alreadyVerified: false });
});

// ------------------------------------------------------------------ change password
const changeBody = z.object({
  // Optional only for accounts made with Google, which have no password yet (checked below).
  current_password: z.string().max(200).optional(),
  new_password: strongPassword,
});

authRouter.post('/change-password', requireAuth, sensitiveLimiter, async (req, res) => {
  const auth = authOf(req);
  const body = changeBody.parse(req.body);
  const user = await findUserById(auth.userId);
  if (!user) throw unauthorized(SESSION_ENDED);
  const hasPassword = /^\$2[aby]\$/.test(user.password_hash);
  if (hasPassword && !body.current_password) {
    throw new HttpError(400, 'Enter your current password.', { current_password: 'Enter your current password.' });
  }
  if (hasPassword && !(await verifyPassword(body.current_password!, user.password_hash))) {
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
  // The Android app names itself and the phone: "MatchifyApp/1.0.0 (Android 15; Pixel 8)".
  const phone = /^MatchifyApp\/\S+ \(Android [^;)]*; ([^)]{1,60})\)/.exec(userAgent);
  if (phone) return `Matchify app on ${phone[1]}`;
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

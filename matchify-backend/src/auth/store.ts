import { config } from '../config.js';
import { pool, type Queryable } from '../db.js';
import { primaryRole, roleKey, toRoleName, type RoleName } from './roles.js';

export interface UserRow {
  user_id: string;
  first_name: string;
  last_name: string | null;
  email: string;
  phone: string | null;
  password_hash: string;
  profile_picture: string | null;
  is_active: boolean;
  email_verified: boolean;
  suspension_reason: string | null;
  suspended_at: Date | null;
  role_names: string[];
}

const USER_SELECT = `
  SELECT u.user_id, u.first_name, u.last_name, u.email, u.phone, u.password_hash,
         u.profile_picture, u.is_active, u.email_verified, u.suspension_reason, u.suspended_at,
         coalesce(array_agg(r.role_name) FILTER (WHERE r.role_name IS NOT NULL), '{}') AS role_names
  FROM users u
  LEFT JOIN user_roles ur ON ur.user_id = u.user_id
  LEFT JOIN roles r ON r.role_id = ur.role_id`;

export async function findUserByEmail(email: string, db: Queryable = pool): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>(`${USER_SELECT} WHERE lower(u.email) = lower($1) GROUP BY u.user_id`, [email]);
  return rows[0] ?? null;
}

export async function findUserById(userId: string, db: Queryable = pool): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>(`${USER_SELECT} WHERE u.user_id = $1 GROUP BY u.user_id`, [userId]);
  return rows[0] ?? null;
}

export function fullName(user: Pick<UserRow, 'first_name' | 'last_name'>): string {
  return [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
}

/** "Hamza Ali Khan" -> first "Hamza", last "Ali Khan". */
export function splitName(full: string): { first: string; last: string | null } {
  const parts = full.trim().split(/\s+/);
  const first = parts.shift() ?? '';
  return { first, last: parts.length ? parts.join(' ') : null };
}

export interface AuthUserDto {
  id: string;
  full_name: string;
  email: string;
  role: RoleName;
  email_verified: boolean;
  /** true for accounts created with Google that haven't set a password yet (they sign in with Google only). */
  google_only: boolean;
  avatar_url?: string;
  /** Admins only: 'main' can add and remove admins, 'junior' can't. */
  admin_level?: 'main' | 'junior';
}

/** The admin named in ADMIN_EMAIL is the main admin; other admins are junior. Without ADMIN_EMAIL every admin is main. */
export function adminLevel(email: string): 'main' | 'junior' {
  return !config.ADMIN_EMAIL || email.trim().toLowerCase() === config.ADMIN_EMAIL ? 'main' : 'junior';
}

export function toAuthUser(user: UserRow): AuthUserDto {
  return {
    id: String(user.user_id),
    full_name: fullName(user),
    email: user.email,
    role: primaryRole(user.role_names),
    email_verified: user.email_verified,
    google_only: !/^\$2[aby]\$/.test(user.password_hash),
    ...(user.profile_picture ? { avatar_url: user.profile_picture } : {}),
    ...(primaryRole(user.role_names) === 'admin' ? { admin_level: adminLevel(user.email) } : {}),
  };
}

/** role_id for each requested role, matched by normalised name. Throws if one is missing. */
export async function roleIds(roles: RoleName[], db: Queryable = pool): Promise<number[]> {
  const { rows } = await db.query<{ role_id: number; role_name: string }>('SELECT role_id, role_name FROM roles');
  return roles.map((role) => {
    const row = rows.find((r) => toRoleName(r.role_name) === role);
    if (!row) throw new Error(`Role "${role}" (${roleKey(role)}) is missing from the roles table. Run migration 003.`);
    return row.role_id;
  });
}

// ------------------------------------------------------------------- sessions

export interface SessionRow {
  session_id: string;
  user_id: string;
  user_agent: string | null;
  ip_address: string | null;
  last_used_at: Date;
  expires_at: Date;
}

export async function createSession(
  input: { userId: string; tokenHash: string; userAgent?: string; ip?: string; ttlMs: number },
  db: Queryable = pool,
): Promise<SessionRow> {
  const { rows } = await db.query<SessionRow>(
    `INSERT INTO user_sessions (user_id, refresh_token_hash, user_agent, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, now() + ($5 || ' milliseconds')::interval)
     RETURNING session_id, user_id, user_agent, ip_address, last_used_at, expires_at`,
    [input.userId, input.tokenHash, input.userAgent?.slice(0, 400) ?? null, input.ip ?? null, String(input.ttlMs)],
  );
  return rows[0]!;
}

/**
 * Swaps an unexpired, unrevoked refresh token for a new one in a single statement,
 * so the same token cannot be used twice even by two simultaneous requests.
 */
export async function rotateSession(oldHash: string, newHash: string, db: Queryable = pool): Promise<SessionRow | null> {
  const { rows } = await db.query<SessionRow>(
    `UPDATE user_sessions
        SET refresh_token_hash = $2, previous_refresh_token_hash = $1, rotated_at = now(), last_used_at = now()
      WHERE refresh_token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
      RETURNING session_id, user_id, user_agent, ip_address, last_used_at, expires_at`,
    [oldHash, newHash],
  );
  return rows[0] ?? null;
}

/**
 * A refresh token that was already swapped for a new one. Within the grace window that's two tabs refreshing at the
 * same moment ('concurrent'); later it means a copy of an old token is being replayed ('reused'), so the session is
 * revoked: whoever holds the current token has to sign in again too.
 */
export async function checkRotatedToken(tokenHash: string, graceMs: number, db: Queryable = pool): Promise<'concurrent' | 'reused' | null> {
  const { rows } = await db.query<{ session_id: string; recent: boolean }>(
    `SELECT session_id, rotated_at > now() - ($2 || ' milliseconds')::interval AS recent
       FROM user_sessions WHERE previous_refresh_token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
    [tokenHash, String(graceMs)],
  );
  const s = rows[0];
  if (!s) return null;
  if (s.recent) return 'concurrent';
  await db.query('UPDATE user_sessions SET revoked_at = now() WHERE session_id = $1', [s.session_id]);
  return 'reused';
}

/** The live session a refresh token currently belongs to (without swapping the token). */
export async function findSessionByHash(tokenHash: string, db: Queryable = pool): Promise<SessionRow | null> {
  const { rows } = await db.query<SessionRow>(
    `SELECT session_id, user_id, user_agent, ip_address, last_used_at, expires_at
       FROM user_sessions WHERE refresh_token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

export async function findActiveSession(sessionId: string, userId: string, db: Queryable = pool): Promise<boolean> {
  const { rowCount } = await db.query(
    `SELECT 1 FROM user_sessions
      WHERE session_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
    [sessionId, userId],
  );
  return (rowCount ?? 0) > 0;
}

export async function touchSession(sessionId: string, db: Queryable = pool): Promise<void> {
  // Only write when the stored value is more than a minute old, to avoid a write per request.
  await db.query(
    `UPDATE user_sessions SET last_used_at = now()
      WHERE session_id = $1 AND last_used_at < now() - interval '1 minute'`,
    [sessionId],
  );
}

export async function revokeSessionByHash(tokenHash: string, db: Queryable = pool): Promise<void> {
  await db.query('UPDATE user_sessions SET revoked_at = now() WHERE refresh_token_hash = $1 AND revoked_at IS NULL', [tokenHash]);
}

export async function revokeSession(sessionId: string, userId: string, db: Queryable = pool): Promise<boolean> {
  const { rowCount } = await db.query(
    'UPDATE user_sessions SET revoked_at = now() WHERE session_id = $1 AND user_id = $2 AND revoked_at IS NULL',
    [sessionId, userId],
  );
  return (rowCount ?? 0) > 0;
}

/** Revokes every active session of the user except `keepSessionId` (if given). Returns how many. */
export async function revokeAllSessions(userId: string, keepSessionId: string | null, db: Queryable = pool): Promise<number> {
  const { rowCount } = await db.query(
    `UPDATE user_sessions SET revoked_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR session_id <> $2::uuid)`,
    [userId, keepSessionId],
  );
  return rowCount ?? 0;
}

export async function listActiveSessions(userId: string, db: Queryable = pool): Promise<SessionRow[]> {
  const { rows } = await db.query<SessionRow>(
    `SELECT session_id, user_id, user_agent, ip_address, last_used_at, expires_at
       FROM user_sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
      ORDER BY last_used_at DESC`,
    [userId],
  );
  return rows;
}

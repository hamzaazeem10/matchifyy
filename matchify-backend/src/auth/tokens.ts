import { createHash, createHmac, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

const ISSUER = 'matchify-api';
const AUDIENCE = 'matchify-web';

export interface AccessClaims {
  /** users.user_id */
  sub: string;
  /** user_sessions.session_id */
  sid: string;
}

export function signAccessToken(claims: AccessClaims): string {
  return jwt.sign({ sid: claims.sid }, config.JWT_SECRET, {
    algorithm: 'HS256',
    subject: claims.sub,
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: config.accessTokenTtlSeconds,
  });
}

/** Returns the claims, or null for any invalid, expired or tampered token. */
export function verifyAccessToken(token: string): AccessClaims | null {
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    if (typeof payload === 'string' || typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
    return { sub: payload.sub, sid: payload.sid };
  } catch {
    return null;
  }
}

/** Opaque random token (refresh tokens, reset links). Only its hash is stored. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * The mobile app's next refresh token, derived from the one it replaces. A phone often loses the answer to a refresh;
 * deriving (instead of drawing at random) lets the server give the same answer again without ever storing a token.
 * Keyed with the server secret, so an old token alone says nothing about the next one.
 */
export function nextMobileToken(current: string): string {
  return createHmac('sha256', config.JWT_SECRET).update(`mobile-refresh:${current}`).digest('base64url');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

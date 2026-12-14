import { OAuth2Client } from 'google-auth-library';
import { config } from '../config.js';

/**
 * "Sign in with Google" (Google Identity Services). The browser gets a signed ID token (a JWT) from Google and sends
 * it here; we check Google's signature, that it was issued for our client ID, that it hasn't expired and that Google
 * has verified the email. Only then is the email trusted.
 */
export interface GoogleProfile {
  /** Google's stable account id ("sub"); emails can change, this can't. */
  sub: string;
  email: string;
  name: string;
  picture?: string;
  /**
   * Whether Google is the authority for this address, so it may be linked to an existing Matchify account with the same
   * email: a Gmail address, or a Google Workspace address whose domain Google confirms in the "hd" claim. Any other
   * address on a Google account was verified once by Google but is not controlled by it, so it alone proves nothing.
   */
  emailAuthoritative: boolean;
}

/** Google's guidance: trust the email for account linking only for @gmail.com or a matching Workspace "hd" domain. */
export function isAuthoritativeGoogleEmail(email: string, hostedDomain: string | undefined): boolean {
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  if (domain === 'gmail.com' || domain === 'googlemail.com') return true;
  return Boolean(hostedDomain) && hostedDomain!.toLowerCase() === domain;
}

export type GoogleVerifier = (credential: string, clientId: string) => Promise<GoogleProfile | null>;

let client: OAuth2Client | null = null;

const verifyWithGoogle: GoogleVerifier = async (credential, clientId) => {
  client ??= new OAuth2Client();
  try {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    const p = ticket.getPayload();
    if (!p?.sub || !p.email || p.email_verified !== true) return null;
    if (p.iss !== 'accounts.google.com' && p.iss !== 'https://accounts.google.com') return null;
    const name = (p.name ?? [p.given_name, p.family_name].filter(Boolean).join(' ')).trim() || p.email.split('@')[0]!;
    const email = p.email.toLowerCase();
    return { sub: p.sub, email, name, emailAuthoritative: isAuthoritativeGoogleEmail(email, p.hd), ...(p.picture ? { picture: p.picture } : {}) };
  } catch {
    return null; // bad signature, wrong audience, expired, malformed
  }
};

let verifier: GoogleVerifier = verifyWithGoogle;

/** Tests swap in a fake so they never call Google. */
export function setGoogleVerifier(next: GoogleVerifier | null): void {
  verifier = next ?? verifyWithGoogle;
}

export function googleClientId(): string {
  return config.GOOGLE_CLIENT_ID.trim();
}

export function verifyGoogleCredential(credential: string): Promise<GoogleProfile | null> {
  return verifier(credential, googleClientId());
}

/*
 * Which email providers Matchify accepts for NEW accounts (registration and staff invitations).
 *
 * An explicit allowlist: an address is accepted only when its domain is EXACTLY one of these, compared in lower case.
 * Valid syntax or working mail servers are not enough, subdomains are not trusted automatically (mail.gmail.com is
 * not gmail.com), and anything else, disposable inboxes included, is refused. Approving a domain says nothing about
 * owning the address: every account still confirms it through the verification email.
 *
 * Configure without code changes:
 *   EMAIL_DOMAIN_ALLOWLIST        replaces the list below (comma separated)
 *   EMAIL_DOMAIN_ALLOWLIST_EXTRA  adds to it (e.g. another university)
 * Existing accounts are never affected: sign-in doesn't check the domain.
 */
import { config } from '../config.js';

export const DEFAULT_EMAIL_DOMAINS = [
  // Google
  'gmail.com',
  'googlemail.com',
  // Microsoft
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  // Yahoo
  'yahoo.com',
  'ymail.com',
  // Apple
  'icloud.com',
  'me.com',
  'mac.com',
  // Proton
  'proton.me',
  'protonmail.com',
  'pm.me',
  // Other long-established providers
  'aol.com',
  'zoho.com',
  'gmx.com',
  // Air University (students and staff)
  'students.au.edu.pk',
  'au.edu.pk',
] as const;

const DOMAIN = /^(?=.{3,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

function parseList(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter((d) => DOMAIN.test(d));
}

/** The active allowlist, sorted and without duplicates. */
export function allowedEmailDomains(): string[] {
  const base = config.EMAIL_DOMAIN_ALLOWLIST ? parseList(config.EMAIL_DOMAIN_ALLOWLIST) : [...DEFAULT_EMAIL_DOMAINS];
  return [...new Set([...base, ...parseList(config.EMAIL_DOMAIN_ALLOWLIST_EXTRA)])].sort();
}

/** Trimmed and lower-cased: the one form addresses are stored and compared in. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** The part after the last "@", or null when there isn't exactly one "@". */
export function domainOf(email: string): string | null {
  const parts = normalizeEmail(email).split('@');
  return parts.length === 2 && parts[0] && parts[1] ? parts[1] : null;
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length]![b.length]!;
}

/** "gmial.com" -> "gmail.com": a likely typo of an approved domain, or null. Never used to accept anything. */
export function suggestDomain(domain: string): string | null {
  let best: string | null = null;
  let bestD = 3;
  for (const d of allowedEmailDomains()) {
    const n = distance(domain, d);
    if (n > 0 && n < bestD) [best, bestD] = [d, n];
  }
  return best;
}

/**
 * Why this address can't be used for a new account, or null when its domain is approved. Expects an address that
 * already passed the format check (validated separately).
 */
export function emailDomainProblem(email: string): string | null {
  const domain = domainOf(email);
  // Non-ASCII (look-alike letters), trailing dots and the like never match the list exactly.
  if (!domain || !DOMAIN.test(domain)) return 'Enter a valid email address.';
  if (allowedEmailDomains().includes(domain)) return null;
  const hint = suggestDomain(domain);
  return hint
    ? `Did you mean @${hint}? Matchify accepts addresses from approved providers only.`
    : `Email addresses at ${domain} aren't supported. Use Gmail, Outlook, Yahoo, iCloud, Proton or your Air University email.`;
}

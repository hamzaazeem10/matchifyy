/**
 * The same approved-provider check the server runs at sign-up (matchify-backend/src/auth/emailDomains.ts). The server
 * is the authority: the sign-up form loads its list from GET /auth/email-domains and only falls back to this copy
 * until that arrives (or in demo mode). Exact domain match, lower case; subdomains aren't trusted automatically.
 */
export const DEFAULT_EMAIL_DOMAINS = [
  'aol.com',
  'au.edu.pk',
  'gmail.com',
  'gmx.com',
  'googlemail.com',
  'hotmail.com',
  'icloud.com',
  'live.com',
  'mac.com',
  'me.com',
  'msn.com',
  'outlook.com',
  'pm.me',
  'proton.me',
  'protonmail.com',
  'students.au.edu.pk',
  'yahoo.com',
  'ymail.com',
  'zoho.com',
];

const DOMAIN = /^(?=.{3,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

export function domainOf(email: string): string | null {
  const parts = email.trim().toLowerCase().split('@');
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

export function suggestDomain(domain: string, domains: readonly string[] = DEFAULT_EMAIL_DOMAINS): string | null {
  let best: string | null = null;
  let bestD = 3;
  for (const d of domains) {
    const n = distance(domain, d);
    if (n > 0 && n < bestD) [best, bestD] = [d, n];
  }
  return best;
}

/** Why this address can't be used for a new account, or null. Same wording as the server. */
export function emailDomainProblem(email: string, domains: readonly string[] = DEFAULT_EMAIL_DOMAINS): string | null {
  const domain = domainOf(email);
  if (!domain || !DOMAIN.test(domain)) return 'Enter a valid email address.';
  if (domains.includes(domain)) return null;
  const hint = suggestDomain(domain, domains);
  return hint
    ? `Did you mean @${hint}? Matchify accepts addresses from approved providers only.`
    : `Email addresses at ${domain} aren't supported. Use Gmail, Outlook, Yahoo, iCloud, Proton or your Air University email.`;
}

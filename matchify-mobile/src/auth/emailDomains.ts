/**
 * The approved-provider check for new accounts, as on the server (matchify-backend/src/auth/emailDomains.ts) and the
 * website. The server's list is the authority (GET /auth/email-domains); this copy covers the moment before it loads.
 */
export const DEFAULT_EMAIL_DOMAINS: readonly string[] = [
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

function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(previous[j]! + 1, row[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = row;
  }
  return previous[b.length]!;
}

/** "gmial.com" -> "gmail.com": a likely typo of an approved domain, or null. */
export function suggestDomain(domain: string, domains: readonly string[] = DEFAULT_EMAIL_DOMAINS): string | null {
  let best: string | null = null;
  let bestDistance = 3;
  for (const d of domains) {
    const n = distance(domain, d);
    if (n > 0 && n < bestDistance) [best, bestDistance] = [d, n];
  }
  return best;
}

/** Why a correctly written address can't be used for a new account, or null. Same wording as the server. */
export function emailDomainProblem(email: string, domains: readonly string[] = DEFAULT_EMAIL_DOMAINS): string | null {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  if (domains.includes(domain)) return null;
  const hint = suggestDomain(domain, domains);
  return hint
    ? `Did you mean @${hint}? Matchify accepts addresses from approved providers only.`
    : `Email addresses at ${domain} aren't supported. Use Gmail, Outlook, Yahoo, iCloud, Proton or your Air University email.`;
}

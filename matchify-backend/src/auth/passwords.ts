import bcrypt from 'bcryptjs';

const COST = 12;

// Compared against when an email is unknown, so a failed login takes the same time
// whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync('matchify-timing-equaliser', COST);

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

export async function verifyPassword(password: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash || !/^\$2[aby]\$/.test(hash)) {
    await bcrypt.compare(password, DUMMY_HASH);
    return false;
  }
  return bcrypt.compare(password, hash);
}

/**
 * Mirrors the web app's strength meter (utils/validation.ts getPasswordStrength, score >= 3):
 * 8+ characters plus at least two of: mixed upper/lower case, a number, a symbol.
 * bcrypt only reads the first 72 bytes, so longer passwords are refused rather than truncated.
 */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Use at least 8 characters.';
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Use at most 72 characters.';
  const extras =
    Number(/[a-z]/.test(password) && /[A-Z]/.test(password)) +
    Number(/\d/.test(password)) +
    Number(/[^A-Za-z0-9]/.test(password));
  if (extras < 2) return 'Choose a stronger password: mix upper and lower case, numbers or symbols.';
  return null;
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

/** Accepts Pakistani mobile numbers: 03XXXXXXXXX, +923XXXXXXXXX, 00923XXXXXXXXX (spaces/dashes ignored). */
export function isValidPkMobile(value: string): boolean {
  const cleaned = value.replace(/[\s\-()]/g, '');
  return /^(\+92|0092|0)3\d{9}$/.test(cleaned);
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too weak' | 'Weak' | 'Fair' | 'Good' | 'Strong';
}

export function getPasswordStrength(password: string): PasswordStrength {
  if (!password) return { score: 0, label: 'Too weak' };
  let points = 0;
  if (password.length >= 8) points++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points++;
  if (/\d/.test(password)) points++;
  if (/[^A-Za-z0-9]/.test(password)) points++;
  if (password.length < 8) points = Math.min(points, 1);
  const labels: PasswordStrength['label'][] = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'];
  const score = points as PasswordStrength['score'];
  return { score, label: labels[score] };
}

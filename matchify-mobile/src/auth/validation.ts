import { z } from 'zod';
import { DEFAULT_EMAIL_DOMAINS, emailDomainProblem } from './emailDomains';

/*
 * The server's rules (matchify-backend/src/validation.ts and auth/passwords.ts), checked on the phone first so people
 * see a problem at once. The server checks everything again; its answer is final.
 */

export const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Email is required.')
  .max(255, 'That email address is too long.')
  .pipe(z.email('Enter a valid email address.'));

/** 0300 1234567, +92 300 1234567 or 0092..., with any spacing. */
export const pkMobileField = z
  .string()
  .trim()
  .min(1, 'Phone number is required.')
  .refine((v) => v === '' || /^(\+92|0092|0)3\d{9}$/.test(v.replace(/[\s\-()]/g, '')), 'Enter a valid Pakistani mobile number, e.g. 0300 1234567.');

export const fullNameField = z
  .string()
  .transform((v) => v.trim().replace(/\s+/g, ' '))
  .superRefine((v, ctx) => {
    const problem = !v
      ? 'Full name is required.'
      : v.length < 3
        ? 'Enter your full name (at least 3 characters).'
        : v.length > 80
          ? 'Your name is too long (80 characters maximum).'
          : v.split(' ').some((part) => part.length > 50)
            ? 'Each part of your name must be 50 characters or fewer.'
            : null;
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

const extras = (password: string) =>
  Number(/[a-z]/.test(password) && /[A-Z]/.test(password)) + Number(/\d/.test(password)) + Number(/[^A-Za-z0-9]/.test(password));

/** UTF-8 length, the way the server counts it: its password hash reads 72 bytes at most. */
const byteLength = (s: string) => encodeURIComponent(s.replace(/[\ud800-\udfff]/g, 'xx')).replace(/%[0-9A-F]{2}/g, 'x').length;

export function passwordProblem(password: string): string | null {
  if (!password) return 'Password is required.';
  if (password.length < 8) return 'Use at least 8 characters.';
  if (byteLength(password) > 72) return 'Use at most 72 characters.';
  if (extras(password) < 2) return 'Add uppercase letters, numbers or symbols to make it stronger.';
  return null;
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too weak' | 'Weak' | 'Fair' | 'Good' | 'Strong';
}

/** The website's meter: 3 or more is accepted. */
export function passwordStrength(password: string): PasswordStrength {
  const points = password.length >= 8 ? 1 + extras(password) : Math.min(extras(password), 1);
  return { score: points as PasswordStrength['score'], label: (['Too weak', 'Weak', 'Fair', 'Good', 'Strong'] as const)[points]! };
}

const newPassword = z.string().superRefine((v, ctx) => {
  const problem = passwordProblem(v);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

const confirmed = (value: { password: string; confirmPassword: string }, ctx: z.RefinementCtx) => {
  if (!value.confirmPassword) ctx.addIssue({ code: 'custom', path: ['confirmPassword'], message: 'Please confirm your password.' });
  else if (value.confirmPassword !== value.password) ctx.addIssue({ code: 'custom', path: ['confirmPassword'], message: 'Passwords do not match.' });
};

export const loginSchema = z.object({ email: emailField, password: z.string().min(1, 'Password is required.').max(200, 'That password is too long.') });

export const REGISTER_ROLES = ['player', 'team_captain', 'ground_owner'] as const;

export const registerSchema = (domains: readonly string[] = DEFAULT_EMAIL_DOMAINS) =>
  z
    .object({
      role: z.enum(REGISTER_ROLES),
      fullName: fullNameField,
      email: emailField.superRefine((email, ctx) => {
        const problem = emailDomainProblem(email, domains);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      }),
      phone: pkMobileField,
      password: newPassword,
      confirmPassword: z.string(),
      acceptTerms: z.boolean().refine(Boolean, 'You must accept the terms to continue.'),
    })
    .check(z.superRefine(confirmed, { when: () => true }));

/** A new account from Google: the email is Google's, and there is no password. */
export const googleSignupSchema = z.object({ role: z.enum(REGISTER_ROLES), fullName: fullNameField, phone: pkMobileField });

export const forgotSchema = z.object({ email: emailField });
export const resetSchema = z.object({ password: newPassword, confirmPassword: z.string() }).check(z.superRefine(confirmed, { when: () => true }));
export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1, 'Enter your current password.').max(200), password: newPassword, confirmPassword: z.string() })
  .check(z.superRefine(confirmed, { when: () => true }));
export const firstPasswordSchema = z.object({ currentPassword: z.string(), password: newPassword, confirmPassword: z.string() }).check(z.superRefine(confirmed, { when: () => true }));
export const profileSchema = z.object({ fullName: fullNameField, phone: pkMobileField });

/** Optional date of birth (YYYY-MM-DD, 10 to 100 years ago); '' means not given. The server checks the same. */
export const dateOfBirthField = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Enter the date as YYYY-MM-DD, e.g. 1998-04-21.')
  .refine((v) => {
    if (v === '' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return true;
    const d = new Date(`${v}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return false;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const years = Number(today.slice(0, 4)) - Number(v.slice(0, 4)) - (today.slice(5) < v.slice(5) ? 1 : 0);
    return years >= 10 && years <= 100;
  }, 'Enter a real date of birth between 10 and 100 years ago.');

/** Players also have the optional date of birth (it tunes the injury-risk advice). */
export const playerProfileSchema = profileSchema.extend({ dateOfBirth: dateOfBirthField });

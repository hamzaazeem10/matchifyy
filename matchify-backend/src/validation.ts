import { z } from 'zod';
import { emailDomainProblem } from './auth/emailDomains.js';

export const emailField = z
  .string({ error: 'Enter your email address.' })
  .trim()
  .toLowerCase()
  .max(255, 'That email address is too long.')
  .email('Enter a valid email address.');

/**
 * For NEW addresses (registration, staff invitations): the format check above, then the approved-provider check
 * (auth/emailDomains.ts). Sign-in keeps using emailField, so existing accounts at other domains still work.
 */
export const newAccountEmailField = emailField.superRefine((email, ctx) => {
  const problem = emailDomainProblem(email);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

/** Accepts 0300 1234567, 03001234567, +92 300 1234567, 0092...; stores +923001234567. */
export const pkMobileField = z
  .string({ error: 'Enter your mobile number.' })
  .transform((v) => v.replace(/[\s\-()]/g, ''))
  .refine((v) => /^(\+92|0092|0)3\d{9}$/.test(v), 'Enter a valid Pakistani mobile number, e.g. 0300 1234567.')
  .transform((v) => `+92${v.slice(-10)}`);

export const fullNameField = z
  .string({ error: 'Enter your full name.' })
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .refine((v) => v.length >= 3, 'Enter your full name (at least 3 characters).')
  .refine((v) => v.length <= 80, 'Your name is too long (80 characters maximum).')
  .refine((v) => v.split(' ').every((part) => part.length <= 50), 'Each part of your name must be 50 characters or fewer.');

export const passwordInput = z.string({ error: 'Enter your password.' }).min(1, 'Enter your password.').max(200);

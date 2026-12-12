import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_EMAIL_DOMAINS, emailDomainProblem, suggestDomain } from '@/auth/emailDomains';
import { changePasswordSchema, loginSchema, passwordProblem, passwordStrength, registerSchema, resetSchema } from '@/auth/validation';
import { fieldErrors } from '@/lib/useForm';

const valid = {
  role: 'player' as const,
  fullName: '  Ahmed   Khan ',
  email: ' Ahmed@Gmail.com ',
  phone: '0300 1234567',
  password: 'Matchday2026',
  confirmPassword: 'Matchday2026',
  acceptTerms: true,
};
const problems = (patch: object) => fieldErrors(registerSchema(), { ...valid, ...patch });

describe('sign-up', () => {
  it('accepts a good form and tidies it', () => {
    expect(registerSchema().parse(valid)).toMatchObject({ fullName: 'Ahmed Khan', email: 'ahmed@gmail.com' });
  });

  it('names every empty field at once', () => {
    const errors = problems({ fullName: '', email: '', phone: '', password: '', confirmPassword: '', acceptTerms: false });
    expect(Object.keys(errors).sort()).toEqual(['acceptTerms', 'confirmPassword', 'email', 'fullName', 'password', 'phone']);
    expect(errors.email).toBe('Email is required.');
  });

  it.each(['0300 1234567', '+92 300 1234567', '00923001234567', '0300-123-4567'])('accepts the phone number %s', (phone) => {
    expect(problems({ phone })).toEqual({});
  });
  it.each(['12345', '051 1234567', '+1 202 555 0100', '0300 12345678'])('refuses the phone number %s', (phone) => {
    expect(problems({ phone }).phone).toMatch(/valid Pakistani mobile/);
  });

  it.each(['plain', 'a@b', 'two@@gmail.com', 'sp ace@gmail.com'])('refuses the email %s', (email) => {
    expect(problems({ email }).email).toBe('Enter a valid email address.');
  });
  it('suggests the provider behind a typo', () => {
    expect(problems({ email: 'ahmed@gmial.com' }).email).toMatch(/Did you mean @gmail.com\?/);
    expect(suggestDomain('example.org')).toBeNull();
  });
  it('refuses providers that are not approved, and follows the list from the server', () => {
    expect(emailDomainProblem('a@mailinator.com')).toMatch(/aren't supported/);
    expect(fieldErrors(registerSchema(['club.pk']), { ...valid, email: 'a@club.pk' })).toEqual({});
  });

  it('refuses passwords that do not match, even while other fields are wrong', () => {
    const errors = problems({ email: '', confirmPassword: 'Different2026' });
    expect(errors.confirmPassword).toBe('Passwords do not match.');
    expect(errors.email).toBeDefined();
  });
  it('cannot be used to ask for a staff or admin account', () => {
    expect(problems({ role: 'admin' }).role).toBeDefined();
  });
});

describe('passwords', () => {
  it.each([
    ['', 'Password is required.'],
    ['Ab1!', 'Use at least 8 characters.'],
    ['password', 'Add uppercase letters, numbers or symbols to make it stronger.'],
    ['password1', 'Add uppercase letters, numbers or symbols to make it stronger.'],
    ['A1' + 'x'.repeat(71), 'Use at most 72 characters.'],
    ['Aa1' + 'é'.repeat(35), 'Use at most 72 characters.'], // 73 bytes
    ['Matchday2026', null],
    ['matchday-2026', null],
  ])('%s', (password, problem) => expect(passwordProblem(password)).toBe(problem));

  it('meter: 3 or more is exactly what is accepted', () => {
    for (const p of ['a', 'Ab1!', 'password', 'password1', 'Password1', 'Passw0rd!', 'matchday-2026']) {
      expect([p, passwordStrength(p).score >= 3]).toEqual([p, passwordProblem(p) === null]);
    }
  });
});

it('sign-in only checks that both fields are there: old passwords may be shorter than today’s rules', () => {
  expect(fieldErrors(loginSchema, { email: 'someone@company.pk', password: 'short' })).toEqual({});
  expect(Object.keys(fieldErrors(loginSchema, { email: '', password: '' }))).toEqual(['email', 'password']);
});

it('reset and change password use the same rules as sign-up', () => {
  expect(fieldErrors(resetSchema, { password: 'weak', confirmPassword: 'weak' })).toEqual({ password: 'Use at least 8 characters.' });
  expect(fieldErrors(changePasswordSchema, { currentPassword: '', password: 'Matchday2026', confirmPassword: 'Matchday2026' })).toEqual({ currentPassword: 'Enter your current password.' });
});

it('the built-in provider list is the server’s', () => {
  const server = readFileSync(resolve(__dirname, '../../matchify-backend/src/auth/emailDomains.ts'), 'utf8');
  const list = /DEFAULT_EMAIL_DOMAINS[^=]*=\s*\[([^\]]*)\]/.exec(server)![1]!;
  expect([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()).toEqual([...DEFAULT_EMAIL_DOMAINS].sort());
});

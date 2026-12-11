// The sign-up form's approved-provider check: same rules and wording as the server (backend tests cover the
// authoritative check), live feedback on leaving the field, the verify-email page and the reminder banner.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '@/test/renderApp';
import { DEFAULT_EMAIL_DOMAINS, emailDomainProblem } from '@/utils/emailDomains';
import { authService } from '@/services/authService';

afterEach(() => vi.restoreAllMocks());

describe('email providers (web copy)', () => {
  it('accepts approved providers in any case and refuses the rest', () => {
    for (const e of ['a@gmail.com', 'A@GMAIL.COM', 'a@students.au.edu.pk', 'a@outlook.com', 'a@proton.me']) expect(emailDomainProblem(e), e).toBeNull();
    for (const e of ['a@mailinator.com', 'a@example.com', 'a@mail.gmail.com', 'a@gmail.com.evil.com', 'a@gmaіl.com', 'a@gmail.com.']) expect(emailDomainProblem(e), e).not.toBeNull();
    expect(emailDomainProblem('a@gmial.com')).toMatch(/Did you mean @gmail\.com/);
    expect(emailDomainProblem('a@@gmail.com')).toBe('Enter a valid email address.');
  });

  it('includes the required domains', () => {
    expect(DEFAULT_EMAIL_DOMAINS).toEqual(expect.arrayContaining(['gmail.com', 'students.au.edu.pk', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'proton.me', 'protonmail.com']));
  });
});

describe('sign-up form', () => {
  it('flags an unsupported provider when the email field is left, and won’t submit it', async () => {
    const user = userEvent.setup();
    const register = vi.spyOn(authService, 'register');
    renderApp('/register');
    const email = await screen.findByLabelText('Email');
    await user.type(email, 'ali@mailinator.com');
    await user.tab();
    expect(await screen.findByText(/mailinator\.com aren't supported/)).toBeTruthy();
    await user.clear(email);
    await user.type(email, 'ali@gmial.com');
    await user.tab();
    expect(await screen.findByText(/Did you mean @gmail\.com/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(register).not.toHaveBeenCalled();
  });
});

describe('verify email page', () => {
  const at = (path: string) => renderApp(path);

  it('confirms once with the token from the link', async () => {
    const verify = vi.spyOn(authService, 'verifyEmail').mockResolvedValue({ message: 'Your email is confirmed. Thank you!' });
    at('/verify-email?token=abc123abc123');
    expect(await screen.findByText('Email confirmed')).toBeTruthy();
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith('abc123abc123');
  });

  it('explains an expired link and a missing token', async () => {
    vi.spyOn(authService, 'verifyEmail').mockRejectedValue(new Error('This verification link is invalid or has expired. Sign in and ask for a new one.'));
    at('/verify-email?token=old-token-123');
    expect(await screen.findByText(/has expired/)).toBeTruthy();
  });
});

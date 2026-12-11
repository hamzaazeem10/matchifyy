// The "confirm your email" banner: only for accounts that are explicitly unverified; resending reports the result.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { authService } from '@/services/authService';

const auth = vi.hoisted(() => ({ user: null as null | { email: string; email_verified?: boolean } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/useToast', () => ({ useToast: () => vi.fn() }));
const { VerifyEmailBanner } = await import('@/components/auth/VerifyEmailBanner');

afterEach(() => vi.restoreAllMocks());

describe('verify email banner', () => {
  it('shows for an unverified account and resends the link', async () => {
    auth.user = { email: 'ali@gmail.com', email_verified: false };
    const resend = vi.spyOn(authService, 'resendVerification').mockResolvedValue({ message: 'Sent', alreadyVerified: false });
    render(<VerifyEmailBanner />);
    expect(screen.getByText('ali@gmail.com')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(resend).toHaveBeenCalledTimes(1);
  });

  it('stays hidden for verified accounts and ones without the field (demo, older sessions)', () => {
    auth.user = { email: 'a@gmail.com', email_verified: true };
    const { container, rerender } = render(<VerifyEmailBanner />);
    expect(container.textContent).toBe('');
    auth.user = { email: 'a@gmail.com' };
    rerender(<VerifyEmailBanner />);
    expect(container.textContent).toBe('');
  });
});

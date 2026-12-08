import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import { useToast } from '@/hooks/useToast';
import { authService } from '@/services/authService';
import { getPasswordStrength } from '@/utils/validation';

interface Errors {
  password?: string;
  confirm?: string;
}

export function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  // Staff invitations use the same link with &invite=1: same form, a welcome instead of "reset".
  const invite = searchParams.get('invite') === '1';
  const navigate = useNavigate();
  const toast = useToast();

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!token) {
    return (
      <div>
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger">
          <ShieldAlert size={22} aria-hidden />
        </div>
        <h1 className="mb-1 text-xl text-text">This reset link is incomplete</h1>
        <p className="mb-6 text-sm text-text-muted">
          Open the link from your email again, or request a new one. Reset links work for 30 minutes.
        </p>
        <Link to="/forgot-password" className="text-sm text-brand hover:underline">
          Request a new reset link
        </Link>
      </div>
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    setFormError(null);

    const next: Errors = {};
    if (!password) next.password = 'Enter a new password.';
    else if (password.length < 8) next.password = 'Use at least 8 characters.';
    else if (getPasswordStrength(password).score < 3) next.password = 'Add uppercase letters, numbers or symbols to make it stronger.';
    if (!confirm) next.confirm = 'Please confirm your new password.';
    else if (confirm !== password) next.confirm = 'Passwords do not match.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setLoading(true);
    try {
      const { message } = await authService.resetPassword(token, password);
      toast(invite ? { title: 'You’re all set', description: 'Sign in with your email and the password you just chose.', tone: 'success' } : { title: 'Password updated', description: message, tone: 'success' });
      navigate('/login', { replace: true });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="mb-1 text-xl text-text">{invite ? 'Welcome to Matchify' : 'Set a new password'}</h1>
      <p className="mb-6 text-sm text-text-muted">
        {invite ? 'You’ve been added as facility staff. Choose a password to finish setting up your account.' : "Choose a new password. You'll be signed out on all your other devices."}
      </p>

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <div>
          <PasswordInput
            label="New password"
            autoComplete="new-password"
            value={password}
            onChange={(v) => {
              setPassword(v);
              if (errors.password) setErrors((p) => ({ ...p, password: undefined }));
            }}
            error={errors.password}
          />
          <PasswordStrengthMeter password={password} />
        </div>

        <PasswordInput
          label="Confirm new password"
          autoComplete="new-password"
          value={confirm}
          onChange={(v) => {
            setConfirm(v);
            if (errors.confirm) setErrors((p) => ({ ...p, confirm: undefined }));
          }}
          error={errors.confirm}
        />

        {formError && (
          <div role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            <p>{formError}</p>
            {/expired|invalid/i.test(formError) && (
              <Link to="/forgot-password" className="mt-1 inline-block font-medium underline">
                Request a new reset link
              </Link>
            )}
          </div>
        )}

        <Button type="submit" fullWidth disabled={loading}>
          {loading ? (
            <>
              <Loader2 size={16} className="animate-spin" /> Updating…
            </>
          ) : invite ? (
            'Set password'
          ) : (
            'Update password'
          )}
        </Button>
      </form>

      <Link to="/login" className="mt-6 inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
        <ArrowLeft size={15} aria-hidden />
        Back to sign in
      </Link>
    </div>
  );
}

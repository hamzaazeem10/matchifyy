import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Loader2, MailCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { authService } from '@/services/authService';
import { isValidEmail } from '@/utils/validation';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    setFormError(null);
    if (!email.trim()) return setError('Email is required.');
    if (!isValidEmail(email)) return setError('Enter a valid email address.');

    setLoading(true);
    try {
      const { message } = await authService.requestPasswordReset(email.trim());
      setSentMessage(message);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  if (sentMessage) {
    return (
      <div>
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-brand-soft text-brand">
          <MailCheck size={22} aria-hidden />
        </div>
        <h1 className="mb-1 text-xl text-text">Check your email</h1>
        <p role="status" className="mb-2 text-sm text-text-muted">
          {sentMessage}
        </p>
        <p className="mb-6 text-sm text-text-faint">
          The link works for 30 minutes. If nothing arrives, check your spam folder or try again.
        </p>
        <div className="flex flex-col gap-2.5">
          <Button type="button" variant="secondary" fullWidth onClick={() => setSentMessage(null)}>
            Use a different email
          </Button>
          <Link to="/login" className="inline-flex items-center justify-center gap-1.5 py-2 text-sm text-text-muted hover:text-text">
            <ArrowLeft size={15} aria-hidden />
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="mb-1 text-xl text-text">Reset your password</h1>
      <p className="mb-6 text-sm text-text-muted">Enter your email and we'll send you a link to choose a new password.</p>

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (error) setError(undefined);
          }}
          placeholder="you@example.com"
          error={error}
        />

        {formError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {formError}
          </p>
        )}

        <Button type="submit" fullWidth disabled={loading}>
          {loading ? (
            <>
              <Loader2 size={16} className="animate-spin" /> Sending…
            </>
          ) : (
            'Send reset link'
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

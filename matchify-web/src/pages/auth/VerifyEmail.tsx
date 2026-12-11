import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { authService } from '@/services/authService';
import { useAuth } from '@/hooks/useAuth';

type State = { kind: 'checking' } | { kind: 'done'; message: string } | { kind: 'failed'; message: string };

/** Opened from the confirmation email. The link works once; the page says plainly whether it did. */
export function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const { user } = useAuth();
  const [state, setState] = useState<State>(token ? { kind: 'checking' } : { kind: 'failed', message: 'This confirmation link is incomplete. Open it from your email again.' });
  const started = useRef(false);

  useEffect(() => {
    // Once only, even when React runs effects twice in development: the token is single use.
    if (!token || started.current) return;
    started.current = true;
    authService
      .verifyEmail(token)
      .then((r) => setState({ kind: 'done', message: r.message }))
      .catch((err: unknown) => setState({ kind: 'failed', message: err instanceof Error ? err.message : 'This link didn’t work. Please try again.' }));
  }, [token]);

  const next = user ? { to: '/dashboard', label: 'Go to your dashboard' } : { to: '/login', label: 'Sign in' };

  return (
    <div role="status" aria-live="polite">
      {state.kind === 'checking' && (
        <div className="flex items-center gap-3 text-text-muted">
          <Loader2 className="animate-spin" size={20} aria-hidden />
          Confirming your email…
        </div>
      )}
      {state.kind === 'done' && (
        <>
          <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-brand-soft text-brand">
            <CheckCircle2 size={22} aria-hidden />
          </div>
          <h1 className="page-title mb-1">Email confirmed</h1>
          <p className="mb-6 text-sm text-text-muted">{state.message}</p>
          <Link to={next.to} className="text-sm font-semibold text-brand hover:underline">
            {next.label}
          </Link>
        </>
      )}
      {state.kind === 'failed' && (
        <>
          <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger">
            <ShieldAlert size={22} aria-hidden />
          </div>
          <h1 className="page-title mb-1">We couldn’t confirm your email</h1>
          <p className="mb-6 text-sm text-text-muted">{state.message}</p>
          <Link to={next.to} className="text-sm font-semibold text-brand hover:underline">
            {user ? 'Ask for a new link from your dashboard' : 'Sign in to ask for a new link'}
          </Link>
        </>
      )}
    </div>
  );
}

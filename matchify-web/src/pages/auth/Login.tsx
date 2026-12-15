import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { Loader2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { GoogleSignIn } from '@/components/auth/GoogleSignIn';
import { useAuth } from '@/hooks/useAuth';
import { authService } from '@/services/authService';
import { sessionStore } from '@/services/sessionStore';
import { useToast } from '@/hooks/useToast';
import { isValidEmail } from '@/utils/validation';
import { routeAccess } from '@/utils/routeAccess';
import { demoRoleOrder, roleDescriptions, roleLabels } from '@/utils/roles';
import type { RoleName } from '@/types';

export function Login() {
  const { user, login, loginAsDemo } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/dashboard';
  // "Admin login" on the landing page: the same sign-in, labelled for admins, without sign-up or Google.
  const [params] = useSearchParams();
  const adminLogin = params.get('admin') === '1';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState<RoleName | null>(null);
  // Read once: explains a redirect caused by an ended session.
  const [sessionExpired] = useState(() => sessionStore.consumeExpiredFlag());
  const demoMode = authService.isDemoMode();

  // Back where they were going, if this account can open it (an owner who followed a player's link gets the dashboard).
  if (user) return <Navigate to={routeAccess(from, user.role) === 'open' ? from : '/dashboard'} replace />;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const nextErrors: typeof errors = {};
    if (!email.trim()) nextErrors.email = 'Email is required.';
    else if (!isValidEmail(email)) nextErrors.email = 'Enter a valid email address.';
    if (!password) nextErrors.password = 'Password is required.';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setLoading(true);
    try {
      await login({ email, password }, remember);
      toast({ title: 'Welcome back', description: 'You are now signed in.', tone: 'success' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setLoading(false);
    }
  }

  async function handleDemo(role: RoleName) {
    setDemoLoading(role);
    try {
      await loginAsDemo(role);
      toast({ title: `Signed in as ${roleLabels[role]} demo`, tone: 'info' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Couldn’t start the demo. Please try again.');
      setDemoLoading(null);
    }
  }

  const busy = loading || demoLoading !== null;

  return (
    <div>
      {adminLogin ? (
        <>
          <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold uppercase tracking-wider text-brand">
            <ShieldCheck size={14} aria-hidden="true" /> Admin
          </p>
          <h1 className="page-title mb-1">Admin sign-in</h1>
          <p className="mb-6 text-sm text-text-muted">For Matchify administrators. Players and venue owners, <Link to="/login" className="text-brand hover:underline">sign in here</Link>.</p>
        </>
      ) : (
        <>
          <h1 className="page-title mb-1">Welcome back</h1>
          <p className="mb-6 text-sm text-text-muted">Sign in to book courts, join matches or manage your facility.</p>
        </>
      )}

      {sessionExpired && (
        <p role="status" className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          Your session has ended. Please sign in again.
        </p>
      )}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (errors.email) setErrors((p) => ({ ...p, email: undefined }));
          }}
          placeholder="you@example.com"
          error={errors.email}
        />

        <PasswordInput
          label="Password"
          value={password}
          onChange={(v) => {
            setPassword(v);
            if (errors.password) setErrors((p) => ({ ...p, password: undefined }));
          }}
          error={errors.password}
          labelAction={
            <Link to="/forgot-password" className="text-xs text-brand hover:underline">
              Forgot password?
            </Link>
          }
        />

        <label className="flex cursor-pointer items-center gap-2 text-sm text-text-muted">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="h-4 w-4 accent-[var(--color-brand)]"
          />
          Remember me on this device
        </label>

        {formError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {formError}
          </p>
        )}

        <Button type="submit" fullWidth disabled={busy}>
          {loading ? (
            <>
              <Loader2 size={16} className="animate-spin" /> Signing in…
            </>
          ) : (
            'Sign in'
          )}
        </Button>
      </form>

{!adminLogin && (
        <>
      <GoogleSignIn text="signin_with" onError={setFormError} />

      <p className="mt-5 text-center text-sm text-text-muted">
        New to Matchify?{' '}
        <Link to="/register" className="text-brand hover:underline">
          Create an account
        </Link>
      </p>
        </>
      )}

      {demoMode && (
        <>
          <div className="my-6 flex items-center gap-3">
            <span className="h-px flex-1 bg-border" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-text-faint">
              Or explore the demo
            </span>
            <span className="h-px flex-1 bg-border" />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {demoRoleOrder.map((role) => (
              <button
                key={role}
                type="button"
                disabled={busy}
                onClick={() => handleDemo(role)}
                className="rounded-xl border border-border bg-surface-raised p-3 text-left transition-colors hover:border-brand/40 hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex items-center justify-between text-sm font-medium text-text">
                  {roleLabels[role]}
                  {demoLoading === role && <Loader2 size={14} className="animate-spin text-brand" />}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-text-faint">{roleDescriptions[role]}</span>
              </button>
            ))}
          </div>
          <p className="mt-3 text-center text-xs text-text-faint">
            Demo mode only. Demo logins: <span className="text-text-muted">owner@matchify.app</span> /{' '}
            <span className="text-text-muted">demo1234</span>
          </p>
        </>
      )}
    </div>
  );
}

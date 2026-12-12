import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { GoogleSignIn } from '@/components/auth/GoogleSignIn';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { getPasswordStrength, isValidEmail, isValidPkMobile } from '@/utils/validation';
import { DEFAULT_EMAIL_DOMAINS, emailDomainProblem } from '@/utils/emailDomains';
import { authService } from '@/services/authService';
import { roleDescriptions, roleLabels } from '@/utils/roles';
import type { RegisterableRole } from '@/types';

const registerableRoles: RegisterableRole[] = ['player', 'team_captain', 'ground_owner'];

interface FormState {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  role: RegisterableRole;
  acceptTerms: boolean;
}

type FormErrors = Partial<Record<keyof FormState, string>>;

function validate(values: FormState, domains: readonly string[]): FormErrors {
  const errors: FormErrors = {};
  if (!values.fullName.trim()) errors.fullName = 'Full name is required.';
  else if (values.fullName.trim().length < 3) errors.fullName = 'Enter your full name.';

  if (!values.email.trim()) errors.email = 'Email is required.';
  else if (!isValidEmail(values.email)) errors.email = 'Enter a valid email address.';
  else {
    const domainError = emailDomainProblem(values.email, domains);
    if (domainError) errors.email = domainError;
  }

  if (!values.phone.trim()) errors.phone = 'Phone number is required.';
  else if (!isValidPkMobile(values.phone)) errors.phone = 'Enter a valid Pakistani mobile number, e.g. 0300 1234567.';

  if (!values.password) errors.password = 'Password is required.';
  else if (values.password.length < 8) errors.password = 'Use at least 8 characters.';
  else if (getPasswordStrength(values.password).score < 3)
    errors.password = 'Add uppercase letters, numbers or symbols to make it stronger.';

  if (!values.confirmPassword) errors.confirmPassword = 'Please confirm your password.';
  else if (values.confirmPassword !== values.password) errors.confirmPassword = 'Passwords do not match.';

  if (!values.acceptTerms) errors.acceptTerms = 'You must accept the terms to continue.';
  return errors;
}

export function Register() {
  const { user, register } = useAuth();
  const toast = useToast();
  const [searchParams] = useSearchParams();

  const requestedRole = searchParams.get('role') as RegisterableRole | null;
  const [values, setValues] = useState<FormState>({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    role: requestedRole && registerableRoles.includes(requestedRole) ? requestedRole : 'player',
    acceptTerms: false,
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // The server's list is the authority; the built-in copy covers the moment before it loads (and demo mode).
  const [domains, setDomains] = useState<readonly string[]>(DEFAULT_EMAIL_DOMAINS);
  useEffect(() => {
    let active = true;
    authService
      .emailDomains()
      .then((list) => active && list.length > 0 && setDomains(list))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  /** Checks the email as soon as the field is left, so an unsupported provider is flagged before submitting. */
  function checkEmail() {
    if (!values.email.trim()) return;
    const problem = !isValidEmail(values.email) ? 'Enter a valid email address.' : emailDomainProblem(values.email, domains);
    setErrors((prev) => ({ ...prev, email: problem ?? undefined }));
  }

  if (user) return <Navigate to="/dashboard" replace />;

  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const nextErrors = validate(values, domains);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setLoading(true);
    try {
      await register({
        full_name: values.fullName,
        email: values.email,
        phone: values.phone,
        password: values.password,
        role: values.role,
      });
      toast({ title: 'Account created', description: 'Welcome to Matchify! Check your inbox to confirm your email address.', tone: 'success' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="page-title mb-1">Create your account</h1>
      <p className="mb-6 text-sm text-text-muted">Join Matchify to find games, courts and players.</p>

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <fieldset>
          <legend className="mb-1.5 text-sm text-text-muted">I am a…</legend>
          <div className="grid grid-cols-3 gap-2">
            {registerableRoles.map((role) => (
              <label
                key={role}
                className="cursor-pointer rounded-xl border border-border bg-surface-raised p-2.5 text-center transition-colors hover:bg-surface-hover has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand"
              >
                <input
                  type="radio"
                  name="role"
                  value={role}
                  checked={values.role === role}
                  onChange={() => setField('role', role)}
                  className="sr-only"
                />
                <span className="block text-sm font-medium text-text">{roleLabels[role]}</span>
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-text-faint">{roleDescriptions[values.role]}</p>
        </fieldset>

        <Input
          label="Full name"
          autoComplete="name"
          value={values.fullName}
          onChange={(e) => setField('fullName', e.target.value)}
          placeholder="Ahmed Khan"
          error={errors.fullName}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Email"
            type="email"
            autoComplete="email"
            value={values.email}
            onChange={(e) => setField('email', e.target.value)}
            onBlur={checkEmail}
            placeholder="you@gmail.com"
            error={errors.email}
            hint={errors.email ? undefined : 'Gmail, Outlook, Yahoo, iCloud, Proton or your Air University email.'}
          />
          <Input
            label="Phone"
            type="tel"
            autoComplete="tel"
            value={values.phone}
            onChange={(e) => setField('phone', e.target.value)}
            placeholder="0300 1234567"
            error={errors.phone}
          />
        </div>

        <div>
          <PasswordInput
            label="Password"
            autoComplete="new-password"
            value={values.password}
            onChange={(v) => setField('password', v)}
            error={errors.password}
          />
          <PasswordStrengthMeter password={values.password} />
        </div>

        <PasswordInput
          label="Confirm password"
          autoComplete="new-password"
          value={values.confirmPassword}
          onChange={(v) => setField('confirmPassword', v)}
          error={errors.confirmPassword}
        />

        <div>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-text-muted">
            <input
              type="checkbox"
              checked={values.acceptTerms}
              onChange={(e) => setField('acceptTerms', e.target.checked)}
              aria-invalid={!!errors.acceptTerms}
              className="mt-0.5 h-4 w-4 accent-[var(--color-brand)]"
            />
            I agree to the Terms of Service and Privacy Policy.
          </label>
          {errors.acceptTerms && <p className="mt-1.5 text-xs text-danger">{errors.acceptTerms}</p>}
        </div>

        {formError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {formError}
          </p>
        )}

        <Button type="submit" fullWidth disabled={loading}>
          {loading ? (
            <>
              <Loader2 size={16} className="animate-spin" /> Creating account…
            </>
          ) : (
            'Create account'
          )}
        </Button>
      </form>

      <GoogleSignIn text="signup_with" defaultRole={values.role === 'facility_staff' ? 'player' : values.role} onError={setGoogleError} />
      {googleError && (
        <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {googleError}
        </p>
      )}

      <p className="mt-5 text-center text-sm text-text-muted">
        Already have an account?{' '}
        <Link to="/login" className="text-brand hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}

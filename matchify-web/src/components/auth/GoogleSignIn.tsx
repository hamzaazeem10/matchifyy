import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { authService } from '@/services/authService';
import { isValidPkMobile } from '@/utils/validation';
import { roleDescriptions, roleLabels } from '@/utils/roles';
import type { GoogleSignupDetails, GoogleSignupNeeded } from '@/types';

/** The parts of Google Identity Services (https://accounts.google.com/gsi/client) that Matchify uses. */
interface GoogleIdentity {
  accounts: {
    id: {
      initialize(config: { client_id: string; callback: (response: { credential?: string }) => void; ux_mode?: 'popup'; auto_select?: boolean }): void;
      renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
    };
  };
}
declare global {
  interface Window {
    google?: GoogleIdentity;
  }
}

const GSI_SRC = 'https://accounts.google.com/gsi/client';
let gsiLoading: Promise<GoogleIdentity> | null = null;

function loadGoogleIdentity(): Promise<GoogleIdentity> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  gsiLoading ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GSI_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => (window.google?.accounts?.id ? resolve(window.google) : reject(new Error('Google sign-in did not load.')));
    script.onerror = () => {
      gsiLoading = null;
      reject(new Error('Google sign-in could not load. Check your connection.'));
    };
    document.head.appendChild(script);
  });
  return gsiLoading;
}

const BUTTON_TEXT = {
  signin_with: 'Sign in with Google',
  signup_with: 'Sign up with Google',
  continue_with: 'Continue with Google',
} as const;

/** Google's "G" mark in its official colours and proportions (from Google's sign-in branding guidelines). */
function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false" className="shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

const ROLES: GoogleSignupDetails['role'][] = ['player', 'team_captain', 'ground_owner'];

interface Props {
  /** "signin_with" on the sign-in page, "signup_with" on the sign-up page (Google's own button wording). */
  text?: 'signin_with' | 'signup_with' | 'continue_with';
  /** Pre-selects the role on the "finish signing up" form. */
  defaultRole?: GoogleSignupDetails['role'];
  onError: (message: string | null) => void;
}

/**
 * "Sign in with Google". Shown only when the server has a Google client ID (GOOGLE_CLIENT_ID); otherwise renders
 * nothing. A Google account that has no Matchify account yet gets a short form for its role and mobile number.
 */
export function GoogleSignIn({ text = 'continue_with', defaultRole = 'player', onError }: Props) {
  const { googleSignIn } = useAuth();
  const toast = useToast();
  const buttonRef = useRef<HTMLDivElement>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [rendered, setRendered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ credential: string; info: GoogleSignupNeeded } | null>(null);
  const [role, setRole] = useState<GoogleSignupDetails['role']>(defaultRole);
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [phoneError, setPhoneError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);

  // Google calls back into a stale closure otherwise.
  const handlerRef = useRef<(credential: string) => void>(() => undefined);
  const handleCredential = async (credential: string) => {
    onError(null);
    setBusy(true);
    try {
      const needs = await googleSignIn(credential);
      if (needs) {
        setPending({ credential, info: needs });
        setFullName(needs.full_name);
      } else {
        toast({ title: 'Signed in with Google', tone: 'success' });
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Google sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    handlerRef.current = handleCredential;
  });

  useEffect(() => {
    let active = true;
    authService
      .googleClientId()
      .then((id) => active && setClientId(id))
      .catch(() => active && setClientId(null));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!clientId || !buttonRef.current) return;
    let active = true;
    loadGoogleIdentity()
      .then((google) => {
        if (!active || !buttonRef.current) return;
        google.accounts.id.initialize({ client_id: clientId, ux_mode: 'popup', callback: (r) => r.credential && handlerRef.current(r.credential) });
        buttonRef.current.innerHTML = '';
        // Google's own button does the sign-in (popup, ID token), but it is drawn in Google's iframe, which can't be
        // styled and shows as a white box on a dark card. So it sits invisibly over the Matchify-styled button below:
        // every click lands on Google's button, and the person sees a button that matches the rest of the form.
        google.accounts.id.renderButton(buttonRef.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          text,
          logo_alignment: 'left',
          width: Math.max(200, Math.min(400, Math.floor(buttonRef.current.clientWidth || 320))),
        });
        setRendered(true);
      })
      .catch((err: Error) => active && onError(err.message));
    return () => {
      active = false;
    };
  }, [clientId, text, onError]);

  async function finishSignup(e: FormEvent) {
    e.preventDefault();
    if (!pending) return;
    setFormError(null);
    if (!isValidPkMobile(phone)) {
      setPhoneError('Enter a valid Pakistani mobile number, e.g. 0300 1234567.');
      return;
    }
    setBusy(true);
    try {
      const still = await googleSignIn(pending.credential, { role, phone, full_name: fullName.trim() || undefined });
      if (still) throw new Error('Please choose how you will use Matchify and enter your mobile number.');
      setPending(null);
      toast({ title: 'Welcome to Matchify', description: 'Your account is ready.', tone: 'success' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Couldn’t create your account. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!clientId) return null;

  return (
    <>
      <div className="my-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-border" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-text-faint">or</span>
        <span className="h-px flex-1 bg-border" />
      </div>
      <div className="group relative mx-auto h-10 w-full max-w-[400px]">
        {/* What the person sees. The click goes to Google's transparent button on top (see above). */}
        <span
          aria-hidden="true"
          className={[
            'flex h-10 w-full items-center justify-center gap-2.5 rounded-full border border-border-strong bg-surface px-5 text-sm font-medium text-text transition-[color,background-color,border-color,box-shadow] duration-150',
            'group-hover:border-brand group-hover:bg-brand-soft dark:group-hover:border-text dark:group-hover:bg-surface-raised',
            'group-focus-within:ring-4 group-focus-within:ring-brand/25 group-active:translate-y-px',
            rendered && !busy ? '' : 'opacity-60',
          ].join(' ')}
        >
          {busy && !pending ? <Loader2 size={18} className="animate-spin text-brand" /> : <GoogleLogo />}
          {busy && !pending ? 'Signing in…' : BUTTON_TEXT[text]}
        </span>
        <div
          ref={buttonRef}
          className={['gsi-overlay absolute inset-0 overflow-hidden rounded-full opacity-0 [&>div]:mx-auto', busy ? 'pointer-events-none' : ''].join(' ')}
        />
        {busy && !pending && (
          <span className="sr-only" role="status">
            Signing in with Google…
          </span>
        )}
      </div>

      <Modal
        open={pending !== null}
        onClose={() => !busy && setPending(null)}
        title="Finish creating your account"
        description={pending ? `Signed in with Google as ${pending.info.email}.` : undefined}
        size="sm"
      >
        <form onSubmit={finishSignup} noValidate className="flex flex-col gap-4">
          <fieldset>
            <legend className="mb-1.5 text-sm text-text-muted">I am a…</legend>
            <div className="grid grid-cols-3 gap-2">
              {ROLES.map((r) => (
                <label
                  key={r}
                  className="cursor-pointer rounded-xl border border-border bg-surface-raised p-2 text-center transition-colors hover:bg-surface-hover has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand"
                >
                  <input type="radio" name="google-role" value={r} checked={role === r} onChange={() => setRole(r)} className="sr-only" />
                  <span className="block text-xs font-medium text-text">{roleLabels[r]}</span>
                </label>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-text-faint">{roleDescriptions[role]}</p>
          </fieldset>
          <Input label="Full name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          <Input
            label="Mobile number"
            type="tel"
            autoComplete="tel"
            placeholder="0300 1234567"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setPhoneError(undefined);
            }}
            error={phoneError}
          />
          {formError && (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {formError}
            </p>
          )}
          <Button type="submit" fullWidth disabled={busy}>
            {busy ? (
              <>
                <Loader2 size={16} className="animate-spin" /> Creating account…
              </>
            ) : (
              'Create account'
            )}
          </Button>
        </form>
      </Modal>
    </>
  );
}

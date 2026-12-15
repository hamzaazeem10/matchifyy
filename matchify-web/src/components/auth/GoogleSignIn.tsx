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
import { currentTheme, onThemeChange } from '@/utils/theme';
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

  // Google's button is drawn for one theme, so it is drawn again when the theme switches.
  const [theme, setTheme] = useState(currentTheme);
  useEffect(() => onThemeChange(setTheme), []);

  useEffect(() => {
    if (!clientId || !buttonRef.current) return;
    let active = true;
    loadGoogleIdentity()
      .then((google) => {
        if (!active || !buttonRef.current) return;
        google.accounts.id.initialize({ client_id: clientId, ux_mode: 'popup', callback: (r) => r.credential && handlerRef.current(r.credential) });
        buttonRef.current.innerHTML = '';
        // Google's own button does the sign-in (popup, ID token). Its dark version suits the dark theme.
        google.accounts.id.renderButton(buttonRef.current, {
          type: 'standard',
          theme: theme === 'dark' ? 'filled_black' : 'outline',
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
  }, [clientId, text, onError, theme]);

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
      {/* Google's own button, shown as it is. It must stay visible: Google ignores clicks on a button that is
          transparent or covered (a guard against tricking people into signing in), so an invisible Google button over
          a styled one silently did nothing in Chrome. */}
      <div className="relative mx-auto flex min-h-10 w-full max-w-[400px] justify-center">
        <div ref={buttonRef} className={['gsi-button flex w-full justify-center', busy ? 'pointer-events-none opacity-60' : ''].join(' ')} />
        {!rendered && <span className="text-sm text-text-faint">Loading Google sign-in…</span>}
        {busy && !pending && (
          <span className="absolute inset-0 flex items-center justify-center gap-2 rounded-full bg-surface/80 text-sm text-text" role="status">
            <Loader2 size={16} className="animate-spin text-brand" aria-hidden="true" /> Signing in with Google…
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

import { useState } from 'react';
import { MailWarning, X } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { authService } from '@/services/authService';

/**
 * Shown to a signed-in user whose email isn't confirmed yet (email_verified === false). Accounts without the field
 * (demo accounts, sessions from before verification existed) see nothing. Can be hidden for this visit.
 */
export function VerifyEmailBanner() {
  const { user } = useAuth();
  const toast = useToast();
  const [hidden, setHidden] = useState(false);
  const [sending, setSending] = useState(false);
  if (!user || user.email_verified !== false || hidden) return null;

  async function resend() {
    setSending(true);
    try {
      const r = await authService.resendVerification();
      toast({ title: r.alreadyVerified ? 'Already confirmed' : 'Link sent', description: r.message, tone: 'success' });
      if (r.alreadyVerified) setHidden(true);
    } catch (err) {
      toast({ title: 'Couldn’t send the link', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setSending(false);
    }
  }

  return (
    <div role="region" aria-label="Confirm your email" className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-text">
      <MailWarning size={18} className="shrink-0 text-warning" aria-hidden />
      <p className="min-w-0 flex-1">
        Please confirm <span className="font-semibold">{user.email}</span>. We sent you a link when you signed up.
      </p>
      <button type="button" onClick={() => void resend()} disabled={sending} className="font-semibold text-brand hover:underline disabled:opacity-60">
        {sending ? 'Sending…' : 'Send a new link'}
      </button>
      <button type="button" onClick={() => setHidden(true)} aria-label="Hide for now" className="rounded-full p-1 text-text-muted hover:text-text">
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}

import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';

/**
 * "Confirm Logout". Cancel (or Escape, or the backdrop) closes it and keeps the session; "Yes, Log Out" signs out on
 * the server, shows a spinner until that finishes (further clicks are ignored), then sends the person to sign-in.
 */
export function LogoutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  async function confirm() {
    const serverConfirmed = await logout();
    navigate('/login', { replace: true });
    toast(
      serverConfirmed
        ? { title: 'You’ve been logged out', tone: 'info' }
        : {
            title: 'Logged out on this device',
            description: 'We couldn’t reach Matchify to end the session everywhere. You can sign out other devices from Settings › Security.',
            tone: 'warning',
          }
    );
  }

  return (
    <ConfirmDialog
      open={open}
      title="Confirm Logout"
      description="Are you sure you want to log out of your Matchify account?"
      confirmLabel="Yes, Log Out"
      busyLabel="Logging out…"
      onConfirm={confirm}
      onClose={onClose}
    />
  );
}

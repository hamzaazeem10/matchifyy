import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

afterEach(cleanup);

function Harness({ onConfirm }: { onConfirm: () => unknown }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <ConfirmDialog
        open={open}
        title="Delete this court?"
        description="Bookings on it are cancelled."
        confirmLabel="Delete court"
        busyLabel="Deleting…"
        danger
        onConfirm={onConfirm}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

describe('ConfirmDialog', () => {
  it('Cancel closes it without running the action', async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(<Harness onConfirm={onConfirm} />);
    await user.click(within(screen.getByRole('dialog', { name: 'Delete this court?' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('shows a spinner while the action runs, ignores a second click and can’t be dismissed mid-request', async () => {
    let finish!: () => void;
    const onConfirm = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const user = userEvent.setup();
    render(<Harness onConfirm={onConfirm} />);
    const dialog = screen.getByRole('dialog', { name: 'Delete this court?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete court' }));
    const busy = within(dialog).getByRole('button', { name: /Deleting…/ });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(busy);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Delete this court?' })).toBeTruthy();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the dialog open with the error when the action fails, and clears it next time', async () => {
    const onConfirm = vi.fn().mockRejectedValueOnce(new Error('This court has upcoming bookings.')).mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    render(<Harness onConfirm={onConfirm} />);
    const dialog = screen.getByRole('dialog', { name: 'Delete this court?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete court' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('This court has upcoming bookings.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(within(screen.getByRole('dialog')).queryByRole('alert')).toBeNull();
  });
});

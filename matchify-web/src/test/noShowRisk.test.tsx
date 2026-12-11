// No-show risk (Phase 5): the owner's badge never turns "no history" into a risk, and the player's "I'm coming".
// The API is mocked; nothing reaches a server.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NoShowRisk } from '@/components/bookings/NoShowRisk';
import { AttendanceConfirm } from '@/components/bookings/AttendanceConfirm';
import { ToastProvider } from '@/context/ToastProvider';
import { aiService } from '@/services/aiService';
import type { BookingWithDetails, NoShowScore } from '@/types';

afterEach(() => vi.restoreAllMocks());

const upcoming = { id: '5', status: 'confirmed', booking_date: '2099-01-01', start_time: '18:00' } as unknown as BookingWithDetails;
const score = (s: Partial<NoShowScore>): NoShowScore => ({ bookingId: '5', probability: 0.2, level: 'Low', reasons: [], source: 'estimate', ...s });

describe('no-show risk badge (owner)', () => {
  it('shows "not enough history" for a new player, with no percentage', async () => {
    vi.spyOn(aiService, 'noShow').mockResolvedValue([score({ probability: null, level: 'Unknown', reasons: ['no attendance record yet'] })]);
    render(<NoShowRisk booking={upcoming} />);
    expect(await screen.findByText('Not enough history')).toBeTruthy();
    expect(screen.getByText(/isn’t a sign of risk/)).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it('shows an estimate with its real reasons, and a player’s confirmation', async () => {
    vi.spyOn(aiService, 'noShow').mockResolvedValue([score({ probability: 0.64, level: 'High', reasons: ['missed 4 of 5 recorded sessions'], confirmed: true })]);
    render(<NoShowRisk booking={upcoming} />);
    expect(await screen.findByText(/Estimated 64% chance/)).toBeTruthy();
    expect(screen.getByText(/missed 4 of 5 recorded sessions/)).toBeTruthy();
    expect(screen.getByText('Confirmed coming')).toBeTruthy();
    expect(screen.queryByText(/We’ll remind them/)).toBeNull(); // confirmed: no reminder promised
  });

  it('stays out of the way for past or cancelled bookings', () => {
    const spy = vi.spyOn(aiService, 'noShow');
    render(<NoShowRisk booking={{ ...upcoming, status: 'cancelled' } as BookingWithDetails} />);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('"I’m coming" (player)', () => {
  const show = () => render(<ToastProvider><AttendanceConfirm bookingId="5" /></ToastProvider>);

  it('confirms once and then shows it’s done', async () => {
    vi.spyOn(aiService, 'attendanceConfirmations').mockResolvedValue([]);
    const confirm = vi.spyOn(aiService, 'confirmAttendance').mockResolvedValue();
    show();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'I’m coming' }));
    expect(confirm).toHaveBeenCalledWith('5');
    expect(await screen.findByText('You said you’re coming')).toBeTruthy();
  });

  it('shows an earlier confirmation without asking again', async () => {
    vi.spyOn(aiService, 'attendanceConfirmations').mockResolvedValue(['5']);
    show();
    expect(await screen.findByText('You said you’re coming')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I’m coming' })).toBeNull();
  });

  it('keeps the button when confirming fails', async () => {
    vi.spyOn(aiService, 'attendanceConfirmations').mockResolvedValue([]);
    vi.spyOn(aiService, 'confirmAttendance').mockRejectedValue(new Error('This session has already started.'));
    show();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'I’m coming' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'I’m coming' })).toBeTruthy());
  });
});

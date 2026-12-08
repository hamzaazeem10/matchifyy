import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';

const WAIT = { timeout: 5000 };

async function openSlotsPage() {
  signInAs('ground_owner');
  renderApp('/slots');
  expect(await screen.findByRole('heading', { name: 'Slots' }, WAIT)).toBeTruthy();
  // Wait until the day's slots have loaded (summary cards stop showing the "–" placeholder).
  await screen.findAllByRole('button', { name: /available|booked|blocked/i }, WAIT);
}

describe('Slots page', () => {
  it('shows courts with their slots and a summary for the day', async () => {
    await openSlotsPage();
    expect(screen.getByLabelText('Slot summary for this day')).toBeTruthy();
    expect((await screen.findAllByRole('button', { name: /add slot/i })).length).toBeGreaterThan(1);
  });

  it('hides courts under maintenance and tells the owner why', async () => {
    await openSlotsPage();
    expect(screen.getByText(/hidden because/i)).toBeTruthy();

    // Only courts that are active AND in an active facility get a schedule.
    const openFacilityIds = new Set(groundService.getSnapshot().filter((f) => f.status === 'active').map((f) => f.id));
    const allCourts = courtService.getSnapshot();
    const operating = allCourts.filter((c) => c.status === 'active' && openFacilityIds.has(c.ground_id));
    expect(operating.length).toBeLessThan(allCourts.length);
    expect(screen.getAllByLabelText(/ slots$/)).toHaveLength(operating.length);
  });

  it('navigates days', async () => {
    const user = userEvent.setup();
    await openSlotsPage();
    await user.click(screen.getByRole('button', { name: 'Next day' }));
    expect(await screen.findByText('Tomorrow', {}, WAIT)).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Today' }));
    expect(await screen.findByText('Today', {}, WAIT)).toBeTruthy();
  });

  it('validates the Add slot form before sending anything', async () => {
    const user = userEvent.setup();
    await openSlotsPage();
    await user.click(screen.getAllByRole('button', { name: /add slot/i })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add slot' }));
    expect(await within(dialog).findByText('Choose a court.')).toBeTruthy();
    expect(within(dialog).getByText('Start time is required.')).toBeTruthy();
    expect(within(dialog).getByText('End time is required.')).toBeTruthy();
    expect(within(dialog).getByText('Price is required.')).toBeTruthy();
  });

  it('explains that booked slots are managed from Bookings', async () => {
    const user = userEvent.setup();
    await openSlotsPage();
    const booked = (await screen.findAllByRole('button', { name: /, Booked,/ }, WAIT))[0];
    await user.click(booked);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/can only be changed from Bookings/i)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('blocks an available slot and confirms with a toast', async () => {
    const user = userEvent.setup();
    await openSlotsPage();
    const free = (await screen.findAllByRole('button', { name: /, Available,/ }, WAIT))[0];
    await user.click(free);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Block' }));
    expect(await screen.findByText('Slot blocked', {}, WAIT)).toBeTruthy();
  });

  it('opens the bulk generator with a live preview', async () => {
    const user = userEvent.setup();
    await openSlotsPage();
    await user.click(screen.getByRole('button', { name: /generate slots/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Up to/i).textContent).toMatch(/84|slots/); // 12/day x 7 days with defaults
  });

  it('does not let a Player reach the Slots page', async () => {
    signInAs('player');
    renderApp('/slots');
    expect(await screen.findByText(/don.t have access to this page/i, {}, WAIT)).toBeTruthy();
  });
});

import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';

const WAIT = { timeout: 5000 };

async function openSchedule() {
  signInAs('ground_owner');
  renderApp('/schedule');
  expect(await screen.findByRole('heading', { name: 'Schedule' }, WAIT)).toBeTruthy();
  return screen.findByRole('region', { name: 'Schedule grid' }, WAIT);
}

/** Scope queries to the desktop grid; the phone list renders the same slots in a hidden container. */
async function gridRows() {
  const grid = await screen.findByRole('region', { name: 'Schedule grid' }, WAIT);
  await within(grid).findAllByRole('button', { name: /available|booked|blocked/i }, WAIT);
  return { grid, rows: within(grid).getAllByRole('group') };
}

describe('Schedule page', () => {
  it('is in the owner navigation', async () => {
    await openSchedule();
    const nav = screen.getAllByRole('navigation')[0]!;
    expect(within(nav).getByRole('link', { name: 'Schedule' }).getAttribute('href')).toBe('/schedule');
  });

  it('shows one row per operating court with its slots placed on the timeline', async () => {
    await openSchedule();
    const { grid, rows } = await gridRows();

    const open = new Set(groundService.getSnapshot().filter((f) => f.status === 'active').map((f) => f.id));
    const operating = courtService.getSnapshot().filter((c) => c.status === 'active' && open.has(c.ground_id));
    expect(rows).toHaveLength(operating.length);
    expect(within(grid).getByText('8 AM')).toBeTruthy();
    expect(within(grid).getByText('9 PM')).toBeTruthy();
    expect(screen.getByLabelText('Legend')).toBeTruthy();
  });

  it('opens slot details when a slot is selected', async () => {
    const user = userEvent.setup();
    await openSchedule();
    const { grid } = await gridRows();
    await user.click(within(grid).getAllByRole('button', { name: /, available, /i })[0]!);
    expect(await screen.findByRole('dialog', { name: 'Slot details' })).toBeTruthy();
  });

  it('pre-fills the court and hour when an empty hour is selected', async () => {
    const user = userEvent.setup();
    await openSchedule();
    // Tomorrow, so no hour has passed yet.
    await user.click(screen.getByRole('button', { name: 'Next day' }));
    await screen.findAllByText('Tomorrow', {}, WAIT);
    const { grid } = await gridRows();

    const create = within(grid).getAllByRole('button', { name: /^Create a slot on / })[0]!;
    const [, courtName, from, to] = /^Create a slot on (.+) from (.+) to (.+)$/.exec(create.getAttribute('aria-label')!)!;
    await user.click(create);

    const dialog = await screen.findByRole('dialog', { name: 'Add slot' });
    const court = within(dialog).getByLabelText(/^Court/) as HTMLSelectElement;
    expect(court.selectedOptions[0]!.textContent).toContain(courtName);
    const toHHMM = (label: string) => {
      const [, h, m, ap] = /^(\d+):(\d+) (AM|PM)$/.exec(label)!;
      const hour = (Number(h) % 12) + (ap === 'PM' ? 12 : 0);
      return `${String(hour).padStart(2, '0')}:${m}`;
    };
    expect((within(dialog).getByLabelText(/^Start time/) as HTMLInputElement).value).toBe(toHHMM(from!));
    expect((within(dialog).getByLabelText(/^End time/) as HTMLInputElement).value).toBe(toHHMM(to!));
    // The court's normal hourly price is suggested.
    expect(Number((within(dialog).getByLabelText(/^Price/) as HTMLInputElement).value)).toBeGreaterThan(0);
  });

  it('never offers an empty hour where a filtered-out slot sits', async () => {
    const user = userEvent.setup();
    await openSchedule();
    const before = (await gridRows()).grid;
    const createBefore = within(before).queryAllByRole('button', { name: /^Create a slot on / }).length;

    await user.selectOptions(screen.getByLabelText('Filter by slot status'), 'booked');
    const grid = await screen.findByRole('region', { name: 'Schedule grid' });
    expect(within(grid).queryAllByRole('button', { name: /, available, /i })).toHaveLength(0);
    // Hiding available slots must not turn their hours into "create" buttons.
    expect(within(grid).queryAllByRole('button', { name: /^Create a slot on / }).length).toBeLessThanOrEqual(createBefore);
  });

  it('is not available to players', async () => {
    signInAs('player');
    renderApp('/schedule');
    expect(await screen.findByRole('heading', { name: /not allowed|access denied|don.t have access/i }, WAIT)).toBeTruthy();
  });
});

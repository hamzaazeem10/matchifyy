import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';

const WAIT = { timeout: 6000 };

async function openAnalytics() {
  signInAs('ground_owner');
  renderApp('/analytics');
  expect(await screen.findByRole('heading', { name: 'Analytics' }, WAIT)).toBeTruthy();
  await screen.findByLabelText('Key figures', {}, WAIT);
}

describe('Analytics page', () => {
  it('shows the key figures, highlights, charts and breakdowns', async () => {
    await openAnalytics();
    const kpis = screen.getByLabelText('Key figures');
    ['Total bookings', 'Revenue', 'Utilization', 'Cancellation rate', 'Active players'].forEach((l) => expect(within(kpis).getByText(l)).toBeTruthy());
    expect(screen.getByLabelText('Highlights')).toBeTruthy();
    ['Booking trend', 'Peak hours', 'Busiest days', 'Court performance', 'Sports', 'Customers'].forEach((h) => expect(screen.getByRole('heading', { name: h })).toBeTruthy());
  });

  it('gives each chart a text summary for people who can’t read it', async () => {
    await openAnalytics();
    expect(screen.getByRole('img', { name: /^Booking trend\. \d+ bookings and \d+ cancellations over 7 days/ })).toBeTruthy();
    expect(screen.getByRole('img', { name: /^Peak hours\. Busiest hour: / })).toBeTruthy();
    expect(screen.getByRole('img', { name: /^Busiest days\. Busiest day: / })).toBeTruthy();
  });

  it('defaults to the last 7 days and switches period', async () => {
    const user = userEvent.setup();
    await openAnalytics();
    expect(screen.getByRole('tab', { name: 'Last 7 days' }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByRole('tab', { name: 'Today' }));
    await waitFor(() => expect(screen.getByRole('img', { name: /over 1 day/ })).toBeTruthy(), WAIT);
    await user.click(screen.getByRole('tab', { name: 'This week' }));
    await waitFor(() => expect(screen.getByRole('img', { name: /over 7 days/ })).toBeTruthy(), WAIT);
  });

  it('filters by sport and resets', async () => {
    const user = userEvent.setup();
    await openAnalytics();
    const before = screen.getAllByRole('progressbar', { name: /share of bookings/ }).length;
    expect(before).toBeGreaterThan(1);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by sport' }), 'Futsal');
    await waitFor(() => {
      const bars = screen.getAllByRole('progressbar', { name: /share of bookings/ });
      expect(bars).toHaveLength(1);
      expect(bars[0].getAttribute('aria-label')).toBe('Futsal share of bookings');
    }, WAIT);

    await user.click(screen.getByRole('button', { name: 'Reset filters' }));
    await waitFor(() => expect(screen.getAllByRole('progressbar', { name: /share of bookings/ }).length).toBe(before), WAIT);
  });

  it('narrows the court list to the chosen facility', async () => {
    const user = userEvent.setup();
    await openAnalytics();
    const courtSelect = screen.getByRole('combobox', { name: 'Filter by court' });
    const allCourts = within(courtSelect).getAllByRole('option').length;
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by facility' }), screen.getAllByRole('option', { name: /Green Valley|Margalla|Saddar/i })[0]);
    expect(within(courtSelect).getAllByRole('option').length).toBeLessThan(allCourts);
  });

  it('lets the owner collapse and expand the court ranking', async () => {
    const user = userEvent.setup();
    await openAnalytics();
    const toggle = await screen.findByRole('button', { name: /^Show all \d+ courts$/ });
    const total = Number(toggle.textContent?.match(/\d+/)?.[0]);
    const collapsed = screen.getAllByRole('progressbar', { name: / utilization$/ }).length;
    expect(collapsed).toBe(8);
    await user.click(toggle);
    expect(screen.getAllByRole('progressbar', { name: / utilization$/ }).length).toBe(total);
    await user.click(screen.getByRole('button', { name: /^Show top 8$/ }));
    expect(screen.getAllByRole('progressbar', { name: / utilization$/ }).length).toBe(8);
  });
});

describe('Custom range', () => {
  it('asks for dates first, then loads the report', async () => {
    const user = userEvent.setup();
    await openAnalytics();
    await user.click(screen.getByRole('tab', { name: 'Custom' }));
    expect(await screen.findByText(/Choose a start and end date/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-31' } });
    // The previous report stays visible (dimmed) while the new range loads, so wait for the new one.
    expect(await screen.findByRole('img', { name: /over 365 days/ }, WAIT)).toBeTruthy();
  });

  it('flags an end date before the start date instead of sending a bad request', async () => {
    const user = userEvent.setup();
    await openAnalytics();
    await user.click(screen.getByRole('tab', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-10' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-01' } });
    expect((await screen.findByRole('alert')).textContent).toMatch(/end date must be on or after the start date/i);
  });

  it('shows a helpful empty state for a period with no bookings, and recovers', async () => {
    const user = userEvent.setup();
    await openAnalytics();
    await user.click(screen.getByRole('tab', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2031-01-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2031-01-07' } });
    expect(await screen.findByText('No bookings in this period', {}, WAIT)).toBeTruthy();
    const reset = screen.getAllByRole('button', { name: 'Reset filters' });
    await user.click(reset[0]);
    expect(await screen.findByLabelText('Key figures', {}, WAIT)).toBeTruthy();
  });
});

describe('Access', () => {
  it('blocks a Player from the Analytics page', async () => {
    signInAs('player');
    renderApp('/analytics');
    expect(await screen.findByText(/don.t have access to this page/i, {}, WAIT)).toBeTruthy();
  });
});

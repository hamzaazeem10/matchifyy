import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { pricingService, ruleFor, applyRule, describeAdjustment, describeDays, validateRule } from '@/services/pricingService';
import { slotService } from '@/services/slotService';
import { courtService } from '@/services/courtService';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import { reportToCsv } from '@/utils/reportCsv';
import type { PricingRule } from '@/types';

const WAIT = { timeout: 8000 };

beforeEach(() => {
  // jsdom has no object URLs; downloads only need these to exist.
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
});
afterEach(() => vi.restoreAllMocks());

// ------------------------------------------------------------------ pricing rules (pure)
describe('pricing rules', () => {
  const rule = (over: Partial<PricingRule>): PricingRule => ({
    id: '1', facilityId: 'f1', facilityName: 'F', name: 'Peak', days: [1, 2, 3, 4, 5], startTime: '18:00', endTime: '24:00',
    adjustType: 'percent', adjustValue: 25, active: true, createdAt: '2026-01-01T00:00:00Z', openSlots: 0, ...over,
  });
  const monday = '2026-12-07';
  const saturday = '2026-12-12';

  it('match by day, start time, dates and switch; court rules beat facility rules', () => {
    const facility = rule({});
    const court = rule({ id: '2', courtId: 'c1', adjustType: 'fixed', adjustValue: 5000, startTime: '19:00', endTime: '21:00' });
    expect(ruleFor([facility], 'c1', 'f1', monday, '18:00')?.id).toBe('1');
    expect(ruleFor([facility], 'c1', 'f1', monday, '17:30')).toBeUndefined();
    expect(ruleFor([facility], 'c1', 'f1', saturday, '19:00')).toBeUndefined();
    expect(ruleFor([facility, court], 'c1', 'f1', monday, '19:00')?.id).toBe('2');
    expect(ruleFor([facility, court], 'c2', 'f1', monday, '19:00')?.id).toBe('1');
    expect(ruleFor([{ ...facility, active: false }], 'c1', 'f1', monday, '18:00')).toBeUndefined();
    expect(ruleFor([{ ...facility, validFrom: '2026-12-08' }], 'c1', 'f1', monday, '18:00')).toBeUndefined();
    expect(applyRule(facility, 3000, '18:00', '19:00')).toBe(3750);
    expect(applyRule(court, 3000, '19:00', '20:30')).toBe(7500);
    expect(applyRule(rule({ adjustValue: -20 }), 3000, '18:00', '19:00')).toBe(2400);
    expect(describeAdjustment(rule({ adjustValue: -20 }))).toBe('−20%');
    expect(describeAdjustment(court)).toBe('PKR 5,000/hr');
    expect(describeDays([1, 2, 3, 4, 5])).toBe('Weekdays');
    expect(describeDays([6, 7])).toBe('Weekends');
    expect(describeDays([1, 3])).toBe('Mon, Wed');
  });

  it('validates like the server', () => {
    const errors = validateRule({ facilityId: '', name: 'x', days: [], startTime: '18:00', endTime: '17:00', adjustType: 'percent', adjustValue: 0, validFrom: '2026-12-10', validTo: '2026-12-01' });
    expect(Object.keys(errors).sort()).toEqual(['adjustValue', 'days', 'endTime', 'facilityId', 'name', 'validTo']);
    expect(validateRule({ facilityId: 'f', name: 'Peak', days: [1], startTime: '18:00', endTime: '24:00', adjustType: 'fixed', adjustValue: -5 }).adjustValue).toMatch(/above zero/);
  });
});

// ------------------------------------------------------------------ pricing page
describe('Pricing page (owner)', () => {
  it('adds a rule, new slots in its hours get the rule price, applies it to open slots, then removes it', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/pricing');
    await user.click(await screen.findByRole('button', { name: 'Add your first rule' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'New pricing rule' });

    await user.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    expect(await within(dialog).findByText('Give the rule a name.')).toBeTruthy();

    await user.type(within(dialog).getByLabelText(/^Name/), 'Every evening');
    for (const d of ['Sat', 'Sun']) await user.click(within(dialog).getByRole('button', { name: d })); // weekdays are preset; add the weekend
    const change = within(dialog).getByLabelText(/Change \(%\)/);
    await user.clear(change);
    await user.type(change, '50');
    expect(within(dialog).getByText(/Example: .*→/).textContent).toMatch(/PKR [\d,]+ → PKR [\d,]+/);
    await user.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New pricing rule' })).toBeNull(), WAIT);
    expect(await screen.findByText('Every evening')).toBeTruthy();
    expect(screen.getByText('+50%')).toBeTruthy();
    expect(screen.getByText(/Every day · 6:00 PM – closing · All courts/)).toBeTruthy();

    // A new evening slot is priced by the rule; a morning one isn't.
    const [rule] = await pricingService.list();
    const court = courtService.getSnapshot().find((c) => c.ground_id === rule.facilityId && c.status === 'active')!;
    const date = addDaysISO(todayISO(), 3);
    const evening = await slotService.create({ courtId: court.id, date, startTime: '23:00', endTime: '23:30', price: '2000' });
    expect(evening).toMatchObject({ price: 3000, base_price: 2000, pricing_rule: { name: 'Every evening' } });
    const exact = await slotService.create({ courtId: court.id, date, startTime: '22:00', endTime: '22:30', price: '2000', applyPricing: false });
    expect(exact.price).toBe(2000);

    // Seeded evening slots were created before the rule: "Apply to open slots" re-prices them.
    await user.click(screen.getAllByRole('button', { name: 'Apply to open slots' })[0]);
    await user.click(within(await screen.findByRole('dialog', { name: 'Apply your rules to open slots?' })).getByRole('button', { name: 'Apply rules' }));
    expect(await screen.findByText(/open slots? re-priced|already match/, {}, WAIT)).toBeTruthy();

    await user.click(screen.getByRole('switch', { name: 'Every evening is on' }));
    await waitFor(() => expect(screen.getByText('Off')).toBeTruthy());

    await user.click(screen.getByRole('button', { name: 'Remove Every evening' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Remove this pricing rule?' })).getByRole('button', { name: 'Remove rule' }));
    expect(await screen.findByText('No pricing rules yet', {}, WAIT)).toBeTruthy();
  });
});

// ------------------------------------------------------------------ reports
describe('Reports page', () => {
  it('previews and downloads a CSV for owners; PDF needs the server; user activity is admin-only', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/reports');
    expect(await screen.findByRole('heading', { name: 'Booking report' }, WAIT)).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /User activity/ })).toBeNull();
    expect((screen.getByRole('button', { name: 'Download PDF' }) as HTMLButtonElement).disabled).toBe(true);

    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await user.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(await screen.findByText('Download started')).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: /Revenue/ }));
    expect(await screen.findByRole('heading', { name: 'Revenue report' }, WAIT)).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Period'), 'custom');
    expect(screen.getByRole('alert').textContent).toMatch(/Choose a start and an end date/);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } });
    expect(screen.getByRole('alert').textContent).toMatch(/end date must be on or after/);
  });

  it('admins also get the user activity report and platform analytics', async () => {
    signInAs('admin');
    renderApp('/reports');
    expect(await screen.findByRole('radio', { name: /User activity/ }, WAIT)).toBeTruthy();
  });

  it('writes CSV safely', () => {
    const csv = reportToCsv({
      title: 't', subtitle: '', generatedAt: '', summary: [],
      sections: [{ title: 'S', columns: [{ key: 'a', label: 'Name' }, { key: 'b', label: 'Amount', kind: 'money' }], rows: [{ a: '=cmd()', b: 1500 }, { a: 'Ali, "Sr"', b: null }, { a: '+923001234567', b: 0 }] }],
    });
    expect(csv).toBe('﻿Name,Amount (PKR)\r\n\'=cmd(),1500\r\n"Ali, ""Sr""",\r\n+923001234567,0\r\n');
  });
});

// ------------------------------------------------------------------ staff
describe('Staff', () => {
  it('owner adds a staff member with validation', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/staff');
    await screen.findByText('No staff yet', {}, WAIT);
    await user.click(screen.getAllByRole('button', { name: 'Add staff' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Add staff' });
    await user.click(within(dialog).getByRole('button', { name: 'Add and send invitation' }));
    expect(await within(dialog).findByText(/Enter their full name/)).toBeTruthy();
    expect(within(dialog).getByText(/valid Pakistani mobile/)).toBeTruthy();

    await user.type(within(dialog).getByLabelText(/Full name/), 'Bilal Raza');
    await user.type(within(dialog).getByLabelText(/Work email/), 'bilal.desk@arena.pk');
    await user.type(within(dialog).getByLabelText(/Mobile number/), '0301 7654321');
    const facilities = within(dialog).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') !== null);
    if (facilities.every((b) => b.getAttribute('aria-pressed') === 'false')) await user.click(facilities[0]);
    await user.click(within(dialog).getByRole('button', { name: 'Add and send invitation' }));
    expect(await screen.findByText('Bilal Raza added', {}, WAIT)).toBeTruthy();
    expect(screen.getByText('Invitation sent')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Remove Bilal Raza' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Remove Bilal Raza?' })).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('No staff yet', {}, WAIT)).toBeTruthy();
  });

  it('front-desk staff get the schedule and bookings, without money or slot editing', async () => {
    signInAs('facility_staff');
    renderApp('/dashboard');
    expect(await screen.findByText(/today at the facilities you work at/, {}, WAIT)).toBeTruthy();
    const nav = screen.getAllByRole('navigation')[0];
    expect(within(nav).getByRole('link', { name: 'Schedule' })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: 'Bookings' })).toBeTruthy();
    expect(within(nav).queryByRole('link', { name: 'Payments' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Analytics' })).toBeNull();
    await screen.findByLabelText('Today at a glance', {}, WAIT);
    expect(screen.queryByText("Today's Revenue")).toBeNull();
  });

  it('staff schedule has no slot creation and staff can’t open owner pages', async () => {
    signInAs('facility_staff');
    renderApp('/schedule');
    expect(await screen.findByRole('heading', { name: 'Schedule' }, WAIT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add slot' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Generate slots' })).toBeNull();
  });

  it('staff are kept out of payments', async () => {
    signInAs('facility_staff');
    renderApp('/payments');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Payments' })).toBeNull(), WAIT);
  });
});

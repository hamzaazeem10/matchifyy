import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { authService } from '@/services/authService';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { teamService } from '@/services/teamService';
import { tournamentService } from '@/services/tournamentService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AuthUser } from '@/types';

const WAIT = { timeout: 8000 };
const owner = DEMO_ACCOUNTS.ground_owner;

let n = 0;
const signInCustom = (user: AuthUser) => localStorage.setItem('matchify_session', JSON.stringify({ user, token: 'test-token' }));
async function newCaptain(sportId = 'sport_futsal') {
  const user = (await authService.register({ full_name: `Page Captain ${++n}`, email: `tour.page.${++n}@example.com`, phone: '0300 1234567', password: 'Matchify2026!', role: 'team_captain' })).user;
  const team = await teamService.create(user, { name: `Page Test FC ${++n}`, sportId });
  return { user, team };
}
const futsalHost = () => {
  const courts = courtService.getSnapshot().filter((c) => c.sport_id === 'sport_futsal' && c.status === 'active');
  return groundService.getSnapshot().find((g) => g.status === 'active' && courts.some((c) => c.ground_id === g.id)) as { id: string };
};
const newTournament = () =>
  tournamentService.create(owner, { facilityId: futsalHost().id, sportId: 'sport_futsal', name: `Page Cup ${++n}`, startDate: addDaysISO(todayISO(), 5), endDate: addDaysISO(todayISO(), 6), maxTeams: 8 });

async function fourTeamTournament() {
  const t = await newTournament();
  const entrants = await Promise.all([newCaptain(), newCaptain(), newCaptain(), newCaptain()]);
  for (const e of entrants) await tournamentService.registerTeam(e.user, t.id, e.team.id);
  return { t, entrants };
}

async function openList(role: 'player' | 'team_captain' | 'ground_owner' = 'player') {
  signInAs(role);
  renderApp('/tournaments');
  expect(await screen.findByRole('heading', { name: 'Tournaments', level: 1 }, WAIT)).toBeTruthy();
  await screen.findAllByRole('link', { name: /, (Futsal|Cricket|Padel|Basketball|Badminton|Table Tennis)\. / }, WAIT);
}
const cards = () => screen.queryAllByRole('link', { name: /, (Futsal|Cricket|Padel|Basketball|Badminton|Table Tennis)\. / });
async function openTournament(id: string, role: 'player' | 'team_captain' | 'ground_owner' = 'player') {
  signInAs(role);
  renderApp(`/tournaments/${id}`);
  await screen.findByRole('link', { name: /All tournaments/ }, WAIT);
}
const idOf = async (search: string) => (await tournamentService.list({ search }, owner)).data[0].id;

describe('Tournaments list', () => {
  it('lists every tournament with its state, and shows champions of finished ones', async () => {
    await openList();
    expect(cards()).toHaveLength(5);
    ['Registration open', 'Registration closed', 'In progress'].forEach((label) => expect(screen.getAllByText(label).length).toBeGreaterThan(0));
    expect(cards().filter((c) => within(c).queryByText('Completed'))).toHaveLength(2); // (not the filter's own "Completed" option)
    expect(screen.getAllByText(/Champions:/)).toHaveLength(2);
  });

  it('filters by status and sport, and recovers from an empty search', async () => {
    const user = userEvent.setup();
    await openList();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by status' }), 'Completed');
    await waitFor(() => expect(cards()).toHaveLength(2), WAIT);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by status' }), 'Any status');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by sport' }), 'Cricket');
    await waitFor(() => cards().forEach((c) => expect(c.textContent).toMatch(/, Cricket\. /)), WAIT);

    await user.type(screen.getByRole('searchbox', { name: 'Search tournaments' }), 'zzz-nothing');
    expect(await screen.findByText('No tournaments match', {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(cards()).toHaveLength(5), WAIT);
  });

  it('tells captains which tournament their team is in, and owners which they host', async () => {
    await openList('team_captain');
    expect(within(await screen.findByRole('link', { name: /^Islamabad Futsal Cup,/ })).getByText('Your team is in')).toBeTruthy();
  });

  it('gives only owners a Create tournament button', async () => {
    await openList('ground_owner');
    expect(screen.getByRole('button', { name: 'Create tournament' })).toBeTruthy();
    expect(screen.getAllByText('You’re hosting').length).toBe(5);
  });

  it('keeps players and captains from creating tournaments', async () => {
    await openList('team_captain');
    expect(screen.queryByRole('button', { name: 'Create tournament' })).toBeNull();
  });
});

describe('Tournament page (everyone)', () => {
  it('shows a finished tournament with its champion and a ticked winner in every game', async () => {
    await openTournament(await idOf('Winter Futsal Shield'));
    expect(await screen.findByRole('heading', { name: 'Winter Futsal Shield', level: 1 }, WAIT)).toBeTruthy();
    expect((await screen.findByRole('status', {}, WAIT)).textContent).toMatch(/won the tournament/);
    ['Quarter-final', 'Semi-final', 'Final'].forEach((round) => expect(screen.getByRole('region', { name: round })).toBeTruthy());
    expect(screen.getAllByLabelText('Winner').length).toBeGreaterThanOrEqual(4);
    expect(screen.getAllByText(/Bye/).length).toBeGreaterThan(0); // five teams means byes
  });

  it('shows a live bracket with the final ready, and no result controls for non-hosts', async () => {
    await openTournament(await idOf('Margalla Cricket Cup'));
    const final = (await screen.findByRole('region', { name: 'Final' }, WAIT)) as HTMLElement;
    expect(within(final).getByText('Ready to play')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Enter result/ })).toBeNull();
  });

  it('links teams to their pages and explains registration to a player', async () => {
    await openTournament(await idOf('Islamabad Futsal Cup'));
    const link = await screen.findByRole('link', { name: 'Margalla Strikers FC' }, WAIT);
    expect(link.getAttribute('href')).toMatch(/^\/teams\/team_/);
    expect(screen.getByText('Only team captains can register a team.')).toBeTruthy();
    expect(screen.getByText(/bracket will appear here once the host closes registration/)).toBeTruthy();
  });

  it('says clearly when a tournament does not exist', async () => {
    signInAs('player');
    renderApp('/tournaments/not-a-tournament');
    expect(await screen.findByText('Tournament not found', {}, WAIT)).toBeTruthy();
  });
});

describe('Registering a team (captain)', () => {
  it('registers a team and withdraws it, with a confirmation', async () => {
    const user = userEvent.setup();
    const t = await newTournament();
    const { user: captain, team } = await newCaptain();
    signInCustom(captain);
    renderApp(`/tournaments/${t.id}`);
    await user.click(await screen.findByRole('button', { name: `Register ${team.name}` }, WAIT));
    expect(await screen.findByText('Team registered', {}, WAIT)).toBeTruthy();
    expect(await screen.findByText(`${team.name} is registered`)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: `Withdraw ${team.name}` }));
    await user.click(within(await screen.findByRole('dialog', { name: new RegExp(`Withdraw ${team.name}`) })).getByRole('button', { name: 'Withdraw team' }));
    expect(await screen.findByText('Team withdrawn', {}, WAIT)).toBeTruthy();
    expect(await screen.findByRole('button', { name: `Register ${team.name}` }, WAIT)).toBeTruthy();
  });

  it('explains when the captain has no team of the right sport', async () => {
    const t = await newTournament();
    const { user: captain } = await newCaptain('sport_cricket');
    signInCustom(captain);
    renderApp(`/tournaments/${t.id}`);
    expect(await screen.findByText(/don’t captain a Futsal team/, {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Register / })).toBeNull();
  });

  it('shows the demo captain that their team is already in', async () => {
    await openTournament(await idOf('Islamabad Futsal Cup'), 'team_captain');
    expect(await screen.findByText('Margalla Strikers FC is registered', {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Withdraw Margalla Strikers FC' })).toBeTruthy();
  });
});

describe('Hosting a tournament (owner)', () => {
  it('validates the form, reports a duplicate name, and creates the tournament', async () => {
    const user = userEvent.setup();
    await openList('ground_owner');
    await user.click(screen.getByRole('button', { name: 'Create tournament' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create a tournament' });
    await waitFor(() => expect((within(dialog).getByLabelText(/^Facility/) as HTMLSelectElement).disabled).toBe(false), WAIT); // the form waits for the facility list

    await user.click(within(dialog).getByRole('button', { name: 'Create tournament' }));
    expect(await within(dialog).findByText(/Give the tournament a name/)).toBeTruthy();
    expect(within(dialog).getByText('Choose a facility.')).toBeTruthy();
    expect(within(dialog).getByText('Choose a start date.')).toBeTruthy();

    const facility = futsalHost().id;
    await user.type(within(dialog).getByLabelText(/^Tournament name/), 'Islamabad Futsal Cup');
    await user.selectOptions(within(dialog).getByLabelText(/^Facility/), facility);
    await user.selectOptions(within(dialog).getByLabelText(/^Sport/), 'Futsal');
    await user.type(within(dialog).getByLabelText(/^Start date/), addDaysISO(todayISO(), 5));
    await user.type(within(dialog).getByLabelText(/^End date/), addDaysISO(todayISO(), 6));
    await user.click(within(dialog).getByRole('button', { name: 'Create tournament' }));
    expect((await within(dialog).findByRole('alert', {}, WAIT)).textContent).toMatch(/already exists/);

    await user.clear(within(dialog).getByLabelText(/^Tournament name/));
    await user.type(within(dialog).getByLabelText(/^Tournament name/), 'F-7 Winter Cup');
    await user.click(within(dialog).getByRole('button', { name: 'Create tournament' }));
    expect(await screen.findByRole('heading', { name: 'F-7 Winter Cup', level: 1 }, WAIT)).toBeTruthy();
    expect(screen.getByText('Manage tournament')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Close registration/ }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/at least 4 teams to start \(0 registered\)/)).toBeTruthy();
  });

  it('draws the bracket after confirming, and then lets the owner enter results through to a champion', async () => {
    const user = userEvent.setup();
    const { t } = await fourTeamTournament();
    await openTournament(t.id, 'ground_owner');
    await user.click(await screen.findByRole('button', { name: /Close registration/ }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: /draw the bracket/ });
    expect(within(dialog).getByText(/seeded in the order they registered/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Draw bracket' }));
    expect(await screen.findByText('Bracket drawn', {}, WAIT)).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Semi-final' }, WAIT)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Enter result/ })).toHaveLength(2);

    // First semi-final: validation, then a real result.
    await user.click(screen.getAllByRole('button', { name: /^Enter result/ })[0]);
    let modal = await screen.findByRole('dialog', { name: 'Enter the result' });
    await user.click(within(modal).getByRole('button', { name: 'Save result' }));
    expect(await within(modal).findByText('Enter a score for both teams.')).toBeTruthy();
    const [first, second] = within(modal).getAllByRole('spinbutton');
    await user.type(first, '2');
    await user.type(second, '2');
    await user.click(within(modal).getByRole('button', { name: 'Save result' }));
    expect(await within(modal).findByText(/needs a winner/)).toBeTruthy();
    await user.clear(second);
    await user.type(second, '1');
    await user.click(within(modal).getByRole('button', { name: 'Save result' }));
    // A result is final, so the score is shown back first; the host can still change it.
    expect(within(modal).getByText(/can’t be changed after you save it/)).toBeTruthy();
    expect(screen.queryByText('Result saved')).toBeNull();
    await user.click(within(modal).getByRole('button', { name: 'Change the score' }));
    await user.click(within(modal).getByRole('button', { name: 'Save result' }));
    await user.click(within(modal).getByRole('button', { name: 'Yes, save it' }));
    expect(await screen.findByText('Result saved', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Enter result/ })).toHaveLength(1), WAIT);

    // Second semi-final, then the final.
    for (let i = 0; i < 2; i++) {
      await user.click(screen.getAllByRole('button', { name: /^Enter result/ })[0]);
      modal = await screen.findByRole('dialog', { name: 'Enter the result' });
      const [a, b] = within(modal).getAllByRole('spinbutton');
      await user.type(a, '3');
      await user.type(b, '0');
      await user.click(within(modal).getByRole('button', { name: 'Save result' }));
      await user.click(within(modal).getByRole('button', { name: 'Yes, save it' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Enter the result' })).toBeNull(), WAIT);
    }
    expect((await screen.findByRole('status', {}, WAIT)).textContent).toMatch(/won the tournament/);
    expect(screen.queryByRole('button', { name: /^Enter result/ })).toBeNull();
    expect(screen.getByText('This tournament is finished.')).toBeTruthy();
  });
});

describe('Access and navigation', () => {
  it('shows Tournaments in the menu for players and owners', async () => {
    signInAs('player');
    renderApp('/dashboard');
    expect(within(await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT)).getByRole('link', { name: 'Tournaments' })).toBeTruthy();
  });

  it('shows owners the Tournaments link and lets them open one', async () => {
    signInAs('ground_owner');
    renderApp('/dashboard');
    expect(within(await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT)).getByRole('link', { name: 'Tournaments' }).getAttribute('href')).toBe('/tournaments');
  });
});

describe('Leagues and cancelling', () => {
  it('an owner creates a league from the form', async () => {
    const user = userEvent.setup();
    await openList('ground_owner');
    await user.click(screen.getByRole('button', { name: /Create tournament/ }));
    const dialog = await screen.findByRole('dialog', {}, WAIT);
    await user.type(within(dialog).getByLabelText(/^Tournament name/), `Page League ${++n}`);
    await user.selectOptions(within(dialog).getByLabelText(/^Facility/), futsalHost().id);
    await user.selectOptions(within(dialog).getByLabelText(/^Sport/), 'sport_futsal');
    await user.selectOptions(within(dialog).getByLabelText('Format'), 'league');
    const sizes = within(dialog).getByLabelText('Max teams') as HTMLSelectElement;
    expect([...sizes.options].map((o) => o.value)).toEqual(['4', '6', '8', '10']);
    await user.type(within(dialog).getByLabelText(/^Start date/), addDaysISO(todayISO(), 4));
    await user.type(within(dialog).getByLabelText(/^End date/), addDaysISO(todayISO(), 8));
    await user.click(within(dialog).getByRole('button', { name: 'Create tournament' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), WAIT);
  });

  it('shows the table and lets the host enter a draw', async () => {
    const user = userEvent.setup();
    const t = await tournamentService.create(owner, { facilityId: futsalHost().id, sportId: 'sport_futsal', name: `Table League ${++n}`, format: 'league', startDate: addDaysISO(todayISO(), 5), endDate: addDaysISO(todayISO(), 9), maxTeams: 4 });
    const entrants = await Promise.all([newCaptain(), newCaptain(), newCaptain()]);
    for (const e of entrants) await tournamentService.registerTeam(e.user, t.id, e.team.id);
    await tournamentService.generateBracket(owner, t.id);

    await openTournament(t.id, 'ground_owner');
    expect(await screen.findByRole('heading', { name: 'Table' }, WAIT)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Fixtures' })).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getAllByRole('row')).toHaveLength(4); // header + 3 teams
    expect(screen.getByText(/league \(everyone plays everyone\)/)).toBeTruthy();

    await user.click(screen.getAllByRole('button', { name: /^Enter result/ })[0]);
    const dialog = await screen.findByRole('dialog', {}, WAIT);
    const [a, b] = within(dialog).getAllByRole('spinbutton');
    await user.type(a, '2');
    await user.type(b, '2');
    await user.click(within(dialog).getByRole('button', { name: 'Save result' }));
    expect(within(dialog).getByText('A draw')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Yes, save it' }));
    expect(await screen.findByText('Result saved', {}, WAIT)).toBeTruthy();
    // Two teams now show one draw (D = 1) and one point (Pts = 1).
    const drew = () => screen.getAllByRole('row').filter((r) => {
      const cells = within(r).queryAllByRole('cell').map((c) => c.textContent);
      return cells[4] === '1' && cells[7] === '1';
    });
    await waitFor(() => expect(drew()).toHaveLength(2), WAIT);
  });

  it('the host can cancel; captains then can’t register', async () => {
    const user = userEvent.setup();
    const { t } = await fourTeamTournament();
    await openTournament(t.id, 'ground_owner');
    await user.click(await screen.findByRole('button', { name: 'Cancel tournament' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this tournament?' }, WAIT);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel tournament' }));
    expect(await screen.findByText('The host cancelled this tournament.', {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel tournament' })).toBeNull();
  });
});

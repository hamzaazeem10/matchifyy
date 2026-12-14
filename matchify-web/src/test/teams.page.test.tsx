import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { authService } from '@/services/authService';
import { teamService } from '@/services/teamService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import type { AuthUser } from '@/types';

const WAIT = { timeout: 8000 };
const captain = DEMO_ACCOUNTS.team_captain;
const player = DEMO_ACCOUNTS.player;

let n = 0;
const newUser = async (name: string): Promise<AuthUser> =>
  (await authService.register({ full_name: name, email: `teams.page.${++n}@example.com`, phone: '0300 1234567', password: 'Matchify2026!', role: 'player' })).user;
const newTeam = () => teamService.create(captain, { name: `Page Test FC ${++n}`, sportId: 'sport_futsal' });

async function openTeams(role: 'player' | 'team_captain' = 'team_captain', path = '/teams') {
  signInAs(role);
  renderApp(path);
  expect(await screen.findByRole('heading', { name: 'Teams', level: 1 }, WAIT)).toBeTruthy();
}
async function openTeam(id: string, role: 'player' | 'team_captain' = 'team_captain') {
  signInAs(role);
  renderApp(`/teams/${id}`);
  await screen.findByRole('link', { name: /All teams/ }, WAIT);
}

describe('Teams page', () => {
  it('shows the captain their team, with how many requests are waiting, and a Create team button', async () => {
    await openTeams();
    const card = await screen.findByRole('link', { name: /^Margalla Strikers FC,/ }, WAIT);
    expect(within(card).getByText('You’re the captain')).toBeTruthy();
    expect(within(card).getByText(/\d+ requests?/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create team' })).toBeTruthy();
  });

  it('shows players their teams, but no Create team button, and says why', async () => {
    await openTeams('player');
    expect(await screen.findAllByRole('link', { name: /members\. / }, WAIT)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Create team' })).toBeNull();
    expect(screen.getByText(/Team captains can create new ones/)).toBeTruthy();
  });

  it('finds teams by search and sport, and recovers from an empty result', async () => {
    const user = userEvent.setup();
    await openTeams('player');
    await user.click(screen.getByRole('tab', { name: 'Find teams' }));
    await screen.findByText(/teams? found/, {}, WAIT);

    await user.type(screen.getByRole('searchbox', { name: 'Search teams' }), 'royals');
    await waitFor(() => expect(screen.getAllByRole('link', { name: /members\. / })).toHaveLength(1), WAIT);
    expect(screen.getByRole('link', { name: /^Rawalpindi Royals,/ })).toBeTruthy();

    await user.clear(screen.getByRole('searchbox', { name: 'Search teams' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search teams' }), 'zzz-nothing');
    expect(await screen.findByText('No teams found', {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(screen.getAllByRole('link', { name: /members\. / }).length).toBeGreaterThan(1), WAIT);
  });
});

describe('Invitations and requests (player)', () => {
  it('accepts an invitation, joins the team, and lands on its page', async () => {
    const user = userEvent.setup();
    await openTeams('player');
    await user.click(screen.getByRole('tab', { name: 'Invitations & requests' }));
    await user.click(await screen.findByRole('button', { name: 'Accept invitation to Rawalpindi Royals' }, WAIT));
    expect(await screen.findByText('You joined Rawalpindi Royals', {}, WAIT)).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Rawalpindi Royals', level: 1 }, WAIT)).toBeTruthy();
    expect(screen.getByText('You’re on this team.')).toBeTruthy();
  });

  it('declines an invitation', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    await teamService.invite(captain, team.id, player.id);
    await openTeams('player');
    await user.click(screen.getByRole('tab', { name: 'Invitations & requests' }));
    await user.click(await screen.findByRole('button', { name: `Decline invitation to ${team.name}` }, WAIT));
    // Nothing is sent until they confirm.
    const dialog = await screen.findByRole('dialog', { name: 'Decline this invitation?' });
    expect(screen.queryByText('Invitation declined')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Decline invitation' }));
    expect(await screen.findByText('Invitation declined', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText(`Invitation to ${team.name}`)).toBeNull(), WAIT);
  });

  it('lists the requests the player sent and withdraws one after confirming', async () => {
    const user = userEvent.setup();
    await openTeams('player');
    await user.click(screen.getByRole('tab', { name: 'Invitations & requests' }));
    const row = await screen.findByLabelText('Request to Islamabad United', {}, WAIT);
    expect(within(row).getByText('Pending')).toBeTruthy();
    await user.click(within(row).getByRole('button', { name: 'Withdraw' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Withdraw your request?' })).getByRole('button', { name: 'Withdraw request' }));
    expect(await screen.findByText('Request withdrawn', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText('Request to Islamabad United')).toBeNull(), WAIT);
  });
});

describe('Creating and editing a team (captain)', () => {
  it('validates the form, reports a duplicate name from the server, and creates the team', async () => {
    const user = userEvent.setup();
    await openTeams();
    await user.click(screen.getByRole('button', { name: 'Create team' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create a team' });

    await user.click(within(dialog).getByRole('button', { name: 'Create team' }));
    expect(await within(dialog).findByText(/Give your team a name/)).toBeTruthy();
    expect(within(dialog).getByText('Choose the sport your team plays.')).toBeTruthy();

    await user.type(within(dialog).getByLabelText(/^Team name/), 'Margalla Strikers FC');
    await user.selectOptions(within(dialog).getByLabelText(/^Sport/), 'Futsal');
    await user.click(within(dialog).getByRole('button', { name: 'Create team' }));
    expect((await within(dialog).findByRole('alert', {}, WAIT)).textContent).toMatch(/already exists/);

    await user.clear(within(dialog).getByLabelText(/^Team name/));
    await user.type(within(dialog).getByLabelText(/^Team name/), 'F-8 Falcons');
    await user.click(within(dialog).getByRole('button', { name: 'Create team' }));
    expect(await screen.findByRole('heading', { name: 'F-8 Falcons', level: 1 }, WAIT)).toBeTruthy();
    expect(screen.getByText('Captain tools')).toBeTruthy();
    expect(screen.getByText('1 of 20')).toBeTruthy();
  });

  it('edits the name and sport, and rejects a name that is taken', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    await openTeam(team.id);
    await user.click(await screen.findByRole('button', { name: 'Edit team' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Edit team' });
    expect((within(dialog).getByLabelText(/^Team name/) as HTMLInputElement).value).toBe(team.name);

    await user.clear(within(dialog).getByLabelText(/^Team name/));
    await user.type(within(dialog).getByLabelText(/^Team name/), 'Rawalpindi Royals');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect((await within(dialog).findByRole('alert', {}, WAIT)).textContent).toMatch(/already exists/);

    await user.clear(within(dialog).getByLabelText(/^Team name/));
    await user.type(within(dialog).getByLabelText(/^Team name/), 'Renamed Rovers');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('heading', { name: 'Renamed Rovers', level: 1 }, WAIT)).toBeTruthy();
    expect(screen.getByText('Team updated')).toBeTruthy();
  });
});

describe('Joining a team', () => {
  it('lets a player request to join, then withdraw', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    await openTeam(team.id, 'player');
    await user.click(await screen.findByRole('button', { name: 'Request to join' }, WAIT));
    expect(await screen.findByText('Request sent', {}, WAIT)).toBeTruthy();
    expect(await screen.findByText(/Your request is waiting for Usman Malik/, {}, WAIT)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Withdraw request' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Withdraw your request?' })).getByRole('button', { name: 'Withdraw request' }));
    expect(await screen.findByRole('button', { name: 'Request to join' }, WAIT)).toBeTruthy();
  });

  it('lets an invited player accept from the team page', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    await teamService.invite(captain, team.id, player.id);
    await openTeam(team.id, 'player');
    expect(await screen.findByText(/invited you to join/, {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));
    expect(await screen.findByText('You’re on this team.', {}, WAIT)).toBeTruthy();
  });

  it('lets a member leave after confirming', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    await teamService.invite(captain, team.id, player.id);
    await teamService.respondToInvitation(player, (await teamService.listMyInvitations(player)).find((i) => i.team.id === team.id)?.id as string, 'accepted');
    await openTeam(team.id, 'player');
    await user.click(await screen.findByRole('button', { name: 'Leave team' }, WAIT));
    await user.click(within(await screen.findByRole('dialog', { name: 'Leave this team?' })).getByRole('button', { name: 'Leave team' }));
    expect(await screen.findByText(`You left ${team.name}`, {}, WAIT)).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Teams', level: 1 }, WAIT)).toBeTruthy();
  });
});

describe('Captain tools', () => {
  it('accepts a request, and the player appears in the member list', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    const asker = await newUser('Hira Tester');
    await teamService.requestToJoin(asker, team.id);
    await openTeam(team.id);
    await user.click(await screen.findByRole('button', { name: 'Accept Hira Tester' }, WAIT));
    expect(await screen.findByText('Hira Tester joined the team', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('2 of 20')).toBeTruthy(), WAIT);
    // A captain only gets a Remove button for people who are on the team, so this proves she is now a member.
    expect(await screen.findByRole('button', { name: 'Remove Hira Tester' }, WAIT)).toBeTruthy();
  });

  it('declines only after confirming, and says what will happen', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    await teamService.requestToJoin(await newUser('Omar Tester'), team.id);
    await openTeam(team.id);
    await user.click(await screen.findByRole('button', { name: 'Decline Omar Tester' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Decline this request?' });
    expect(within(dialog).getByText(/won’t be able to ask again/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Decline request' }));
    expect(await screen.findByText('Request declined', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Decline Omar Tester' })).toBeNull(), WAIT);
  });

  it('searches for a player, invites them, and can cancel the invitation', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    await newUser('Zara Tester');
    await openTeam(team.id);
    await user.click(await screen.findByRole('button', { name: 'Invite players' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Invite players' });
    await user.type(within(dialog).getByRole('searchbox', { name: 'Search players' }), 'z');
    expect(within(dialog).getByText(/at least two letters/)).toBeTruthy();
    await user.type(within(dialog).getByRole('searchbox', { name: 'Search players' }), 'ara');
    await user.click(await within(dialog).findByRole('button', { name: 'Invite Zara Tester' }, WAIT));
    expect(await screen.findByText('Invitation sent', {}, WAIT)).toBeTruthy();
    expect(await within(dialog).findByText('Invited', {}, WAIT)).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel invitation for Zara Tester' }, WAIT));
    const confirm = await screen.findByRole('dialog', { name: 'Cancel this invitation?' });
    await user.click(within(confirm).getByRole('button', { name: 'Cancel invitation' }));
    expect(await screen.findByText('Invitation cancelled', {}, WAIT)).toBeTruthy();
  });

  it('removes a member after confirming', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    const member = await newUser('Danish Tester');
    await teamService.invite(captain, team.id, member.id);
    await teamService.respondToInvitation(member, (await teamService.listMyInvitations(member))[0].id, 'accepted');
    await openTeam(team.id);
    await user.click(await screen.findByRole('button', { name: 'Remove Danish Tester' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Danish Tester?' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove player' }));
    expect(await screen.findByText('Danish Tester removed', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove Danish Tester' })).toBeNull(), WAIT);
  });

  it('disbands the team after confirming, and it is gone', async () => {
    const user = userEvent.setup();
    const team = await newTeam();
    await openTeam(team.id);
    await user.click(await screen.findByRole('button', { name: 'Disband team' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Disband this team?' });
    expect(within(dialog).getByText(/can’t be undone/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Disband team' }));
    expect(await screen.findByText('Team disbanded', {}, WAIT)).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Teams', level: 1 }, WAIT)).toBeTruthy();
    await expect(teamService.getById(team.id, captain)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('does not show captain tools to a player', async () => {
    const team = await newTeam();
    await openTeam(team.id, 'player');
    await screen.findByRole('button', { name: 'Request to join' }, WAIT);
    ['Invite players', 'Edit team', 'Disband team'].forEach((name) => expect(screen.queryByRole('button', { name })).toBeNull());
  });
});

describe('Access and navigation', () => {
  it('says clearly when a team does not exist', async () => {
    signInAs('player');
    renderApp('/teams/not-a-team');
    expect(await screen.findByText('Team not found', {}, WAIT)).toBeTruthy();
  });

  it('gives players a Teams link, and keeps facility owners out', async () => {
    signInAs('player');
    renderApp('/dashboard');
    expect(within(await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT)).getByRole('link', { name: 'Teams' })).toBeTruthy();
  });

  it('blocks a facility owner from teams', async () => {
    signInAs('ground_owner');
    renderApp('/teams');
    expect(await screen.findByText(/don.t have access to this page/i, {}, WAIT)).toBeTruthy();
  });
});

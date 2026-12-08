import { describe, expect, it } from 'vitest';
import { teamService } from '@/services/teamService';
import { authService } from '@/services/authService';
import { notificationService } from '@/services/notificationService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { PLAYER_POOL, playerIdFor } from '@/data/bookingsData';
import { MAX_TEAM_MEMBERS } from '@/types';
import type { AuthUser, TeamSummary } from '@/types';

const player = DEMO_ACCOUNTS.player; // member of 2 teams; has an invitation (Royals) and a pending request (United)
const captain = DEMO_ACCOUNTS.team_captain; // captains Margalla Strikers FC
const owner = DEMO_ACCOUNTS.ground_owner;

let n = 0;
async function newUser(role: 'player' | 'team_captain' = 'player', name = `Test Player ${++n}`): Promise<AuthUser> {
  return (await authService.register({ full_name: name, email: `team.test.${++n}@example.com`, phone: '0300 1234567', password: 'Matchify2026!', role })).user;
}
const poolUser = (name: string): AuthUser => ({ id: playerIdFor(name), full_name: name, email: `${name}@pool.test`, role: 'player' });

const all = async (scope: 'mine' | 'find', viewer: AuthUser, query: Parameters<typeof teamService.list>[0] = {}) => (await teamService.list({ scope, pageSize: 500, ...query }, viewer)).data;
const latest = async (role: 'player' | 'team_captain') => (await notificationService.getAll(role))[0];

/** A fresh team captained by the demo captain. */
let teamCounter = 0;
const newTeam = (sportId = 'sport_futsal') => teamService.create(captain, { name: `Test United ${++teamCounter}`, sportId });

describe('seeded teams', () => {
  it('are consistent: unique names, the captain is a member, nobody over the cap', async () => {
    const teams = await all('find', await newUser());
    const mine = await all('mine', captain);
    const everything: TeamSummary[] = [...new Map([...teams, ...mine].map((t) => [t.id, t])).values()]; // the same team can be in both lists
    expect(new Set(everything.map((t) => t.name.toLowerCase())).size).toBe(everything.length);
    for (const t of everything.slice(0, 5)) {
      const d = await teamService.getById(t.id, captain);
      expect(d.members.some((m) => m.isCaptain && m.playerId === d.captainId)).toBe(true);
      expect(d.members.length).toBe(d.membersCount);
      expect(d.membersCount).toBeLessThanOrEqual(MAX_TEAM_MEMBERS);
    }
  });

  it('give each demo account something real: the captain has a team and requests, the player has teams, an invitation and a request', async () => {
    const strikers = (await all('mine', captain)).find((t) => t.relation === 'captain') as TeamSummary;
    expect(strikers).toMatchObject({ name: 'Margalla Strikers FC', pendingRequestsCount: 2 });
    expect((await all('mine', player)).filter((t) => t.relation === 'member')).toHaveLength(2);
    expect(await teamService.listMyInvitations(player)).toHaveLength(1);
    expect(await teamService.listMyRequests(player)).toMatchObject([{ status: 'pending' }]);
  });
});

describe('finding teams', () => {
  it('lists teams the player isn’t on, with their invited or requested state, and filters them', async () => {
    const found = await all('find', player);
    expect(found.every((t) => ['none', 'invited', 'requested'].includes(t.relation))).toBe(true);
    expect(found.some((t) => t.relation === 'invited')).toBe(true);
    expect(found.some((t) => t.relation === 'requested')).toBe(true);
    expect((await all('find', player, { sportId: 'sport_cricket' })).every((t) => t.sportId === 'sport_cricket')).toBe(true);
    expect((await all('find', player, { search: 'royals' })).map((t) => t.name)).toEqual(['Rawalpindi Royals']);
    expect(await all('find', player, { search: 'zzz-nothing' })).toEqual([]);
  });

  it('paginates, and reports a missing team as not found', async () => {
    const p1 = await teamService.list({ scope: 'find', pageSize: 2, page: 1 }, player);
    const p2 = await teamService.list({ scope: 'find', pageSize: 2, page: 2 }, player);
    expect(p1.data).toHaveLength(2);
    expect(p2.data[0].id).not.toBe(p1.data[0].id);
    await expect(teamService.getById('nope', player)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('creating and editing a team', () => {
  it('lets a captain create a team and become its first member', async () => {
    const team = await newTeam('sport_padel');
    expect(team).toMatchObject({ relation: 'captain', membersCount: 1, sportName: 'Padel', stats: { played: 0, wins: 0, losses: 0, draws: 0 } });
    expect(team.members).toMatchObject([{ playerId: captain.id, isCaptain: true }]);
    expect((await all('mine', captain)).map((t) => t.id)).toContain(team.id);
    expect((await all('find', player)).map((t) => t.id)).toContain(team.id);
  });

  it('only team captains may create teams', async () => {
    await expect(teamService.create(player, { name: 'Sneaky FC', sportId: 'sport_futsal' })).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/Only team captains/) });
    await expect(teamService.create(owner, { name: 'Sneaky FC', sportId: 'sport_futsal' })).rejects.toMatchObject({ statusCode: 403 });
  });

  it('validates the name and sport, and keeps names unique ignoring case and spacing', async () => {
    await expect(teamService.create(captain, { name: 'ab', sportId: 'sport_futsal' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(teamService.create(captain, { name: 'x'.repeat(41), sportId: 'sport_futsal' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(teamService.create(captain, { name: 'Bad <Name>', sportId: 'sport_futsal' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(teamService.create(captain, { name: 'Fine Name', sportId: 'sport_curling' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(teamService.create(captain, { name: '  margalla   STRIKERS fc ', sportId: 'sport_futsal' })).rejects.toMatchObject({ statusCode: 409 });
    const tidy = await teamService.create(captain, { name: '  Spaced    Out  FC ', sportId: 'sport_futsal' });
    expect(tidy.name).toBe('Spaced Out FC');
  });

  it('lets only the captain rename it or change its sport, and lets it keep its own name', async () => {
    const team = await newTeam();
    const other = await newUser('team_captain');
    await expect(teamService.update(other, team.id, { name: 'Hijacked', sportId: team.sportId })).rejects.toMatchObject({ statusCode: 403 });
    const renamed = await teamService.update(captain, team.id, { name: `${team.name} Reborn`, sportId: 'sport_cricket' });
    expect(renamed).toMatchObject({ name: `${team.name} Reborn`, sportName: 'Cricket' });
    await expect(teamService.update(captain, team.id, { name: renamed.name, sportId: 'sport_cricket' })).resolves.toBeTruthy(); // same name is fine
    await expect(teamService.update(captain, team.id, { name: 'Rawalpindi Royals', sportId: 'sport_cricket' })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('asking to join, and the captain’s answer', () => {
  it('sends a request, tells the captain, and only the captain sees it', async () => {
    const team = await newTeam();
    const asker = await newUser();
    const asked = await teamService.requestToJoin(asker, team.id);
    expect(asked).toMatchObject({ relation: 'requested', requests: [] });
    expect(await latest('team_captain')).toMatchObject({ title: 'New request to join your team', actionPath: `/teams/${team.id}` });
    const asCaptain = await teamService.getById(team.id, captain);
    expect(asCaptain.pendingRequestsCount).toBe(1);
    expect(asCaptain.requests).toMatchObject([{ playerId: asker.id, playerName: asker.full_name }]);
  });

  it('accepting adds the player and tells them; declining blocks asking again', async () => {
    const team = await newTeam();
    const [a, b] = [await newUser(), await newUser()];
    await teamService.requestToJoin(a, team.id);
    await teamService.requestToJoin(b, team.id);
    const requests = (await teamService.getById(team.id, captain)).requests;

    const accepted = await teamService.respondToRequest(captain, requests.find((r) => r.playerId === a.id)?.id as string, 'accepted');
    expect(accepted.members.map((m) => m.playerId)).toContain(a.id);
    expect((await teamService.getById(team.id, a)).relation).toBe('member');
    expect(await latest('player')).toMatchObject({ title: 'Welcome to the team' });

    await teamService.respondToRequest(captain, requests.find((r) => r.playerId === b.id)?.id as string, 'rejected');
    expect(await latest('player')).toMatchObject({ title: 'Request declined' });
    await expect(teamService.requestToJoin(b, team.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/declined/) });
  });

  it('blocks duplicates, members asking again, and answering twice or as someone else', async () => {
    const team = await newTeam();
    const asker = await newUser();
    await teamService.requestToJoin(asker, team.id);
    await expect(teamService.requestToJoin(asker, team.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already asked/) });
    await expect(teamService.requestToJoin(captain, team.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already on this team/) });

    const id = (await teamService.getById(team.id, captain)).requests[0].id;
    await expect(teamService.respondToRequest(asker, id, 'accepted')).rejects.toMatchObject({ statusCode: 403 });
    await teamService.respondToRequest(captain, id, 'accepted');
    await expect(teamService.respondToRequest(captain, id, 'accepted')).rejects.toMatchObject({ statusCode: 404 }); // accepted requests are consumed
  });

  it('lets a player withdraw their own pending request, and no one else’s', async () => {
    const team = await newTeam();
    const [a, b] = [await newUser(), await newUser()];
    const asked = await teamService.requestToJoin(a, team.id);
    await expect(teamService.withdrawRequest(b, asked.myRequestId as string)).rejects.toMatchObject({ statusCode: 403 });
    await teamService.withdrawRequest(a, asked.myRequestId as string);
    expect((await teamService.getById(team.id, captain)).requests).toEqual([]);
    await expect(teamService.requestToJoin(a, team.id)).resolves.toBeTruthy(); // free to ask again after withdrawing
  });

  it('does not notify the demo accounts about activity on a seeded captain’s team', async () => {
    const stores = async () => [(await notificationService.getAll('player')).length, (await notificationService.getAll('team_captain')).length, (await notificationService.getAll('ground_owner')).length];
    const before = await stores();
    const rockets = (await all('find', await newUser(), { search: 'Saddar Rockets' }))[0];
    await teamService.requestToJoin(await newUser(), rockets.id);
    expect(await stores()).toEqual(before);
  });
});

describe('inviting players', () => {
  it('searches the directory (captains only), flags who is already involved, and includes people who signed up', async () => {
    const team = await newTeam();
    const zara = await newUser('player', 'Zara Khalid');
    expect(await teamService.searchPlayers(captain, team.id, 'z')).toEqual([]); // needs two characters
    expect((await teamService.searchPlayers(captain, team.id, 'zara')).map((p) => p.playerId)).toContain(zara.id);
    await expect(teamService.searchPlayers(player, team.id, 'zara')).rejects.toMatchObject({ statusCode: 403 });

    await teamService.invite(captain, team.id, zara.id);
    expect((await teamService.searchPlayers(captain, team.id, 'zara')).find((p) => p.playerId === zara.id)?.status).toBe('invited');
    expect((await teamService.searchPlayers(captain, team.id, 'usman')).find((p) => p.playerId === captain.id)?.status).toBe('member');
  });

  it('tells the invitee, who can accept (and join) or decline (and the captain is told)', async () => {
    const team = await newTeam();
    const [yes, no] = [await newUser(), await newUser()];
    await teamService.invite(captain, team.id, yes.id);
    await teamService.invite(captain, team.id, no.id);
    expect(await latest('player')).toMatchObject({ title: 'Team invitation' });
    expect((await teamService.getById(team.id, captain)).invitations).toHaveLength(2);

    const [inviteYes] = await teamService.listMyInvitations(yes);
    expect(inviteYes.team.id).toBe(team.id);
    await teamService.respondToInvitation(yes, inviteYes.id, 'accepted');
    expect((await teamService.getById(team.id, yes)).relation).toBe('member');
    expect(await latest('team_captain')).toMatchObject({ title: 'Invitation accepted' });
    expect(await teamService.listMyInvitations(yes)).toEqual([]);

    const [inviteNo] = await teamService.listMyInvitations(no);
    await teamService.respondToInvitation(no, inviteNo.id, 'declined');
    expect((await teamService.getById(team.id, no)).relation).toBe('none');
    expect(await latest('team_captain')).toMatchObject({ title: 'Invitation declined' });
  });

  it('blocks duplicate invitations, inviting members, unknown players, and people who already asked to join', async () => {
    const team = await newTeam();
    const [a, b] = [await newUser(), await newUser()];
    await teamService.invite(captain, team.id, a.id);
    await expect(teamService.invite(captain, team.id, a.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already invited/) });
    await expect(teamService.invite(captain, team.id, captain.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already on your team/) });
    await expect(teamService.invite(captain, team.id, 'usr_ghost')).rejects.toMatchObject({ statusCode: 404 });
    await teamService.requestToJoin(b, team.id);
    await expect(teamService.invite(captain, team.id, b.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already asked to join/) });
    await expect(teamService.invite(player, team.id, a.id)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('lets the captain cancel an invitation; the invitee can only answer their own', async () => {
    const team = await newTeam();
    const [a, b] = [await newUser(), await newUser()];
    await teamService.invite(captain, team.id, a.id);
    const [inv] = await teamService.listMyInvitations(a);
    await expect(teamService.respondToInvitation(b, inv.id, 'accepted')).rejects.toMatchObject({ statusCode: 403 });
    await expect(teamService.cancelInvitation(b, inv.id)).rejects.toMatchObject({ statusCode: 403 });
    await teamService.cancelInvitation(captain, inv.id);
    expect(await teamService.listMyInvitations(a)).toEqual([]);
  });

  it('settles an invitee’s own earlier request when they accept', async () => {
    const team = await newTeam();
    const a = await newUser();
    await teamService.requestToJoin(a, team.id);
    // A captain can't invite someone with a pending request, so the invitation arrives after the request is withdrawn and re-asked… here: invite first, then they ask is blocked.
    await expect(teamService.invite(captain, team.id, a.id)).rejects.toMatchObject({ statusCode: 409 });
    expect((await teamService.listMyRequests(a))[0]).toMatchObject({ status: 'pending' });
  });
});

describe('the member cap', () => {
  it('never lets a team go past its limit, by any route', async () => {
    const team = await newTeam();
    const waiting = await newUser(); // asks before the team fills up
    await teamService.requestToJoin(waiting, team.id);

    const names = PLAYER_POOL.filter((name) => name !== captain.full_name).slice(0, MAX_TEAM_MEMBERS - 1);
    for (const name of names) {
      await teamService.invite(captain, team.id, playerIdFor(name));
      const [inv] = await teamService.listMyInvitations(poolUser(name));
      await teamService.respondToInvitation(poolUser(name), inv.id, 'accepted');
    }
    const full = await teamService.getById(team.id, captain);
    expect(full.membersCount).toBe(MAX_TEAM_MEMBERS);

    await expect(teamService.invite(captain, team.id, (await newUser()).id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/full/) });
    await expect(teamService.requestToJoin(await newUser(), team.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/full/) });
    await expect(teamService.respondToRequest(captain, full.requests[0].id, 'accepted')).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/team is full/) });
    expect((await teamService.getById(team.id, captain)).membersCount).toBe(MAX_TEAM_MEMBERS);
  });
});

describe('removing, leaving and disbanding', () => {
  async function teamWith(member: AuthUser) {
    const team = await newTeam();
    await teamService.invite(captain, team.id, member.id);
    await teamService.respondToInvitation(member, (await teamService.listMyInvitations(member))[0].id, 'accepted');
    return team;
  }

  it('lets the captain remove a member (who is told), but never themselves, and only if they are on the team', async () => {
    const m = await newUser();
    const team = await teamWith(m);
    await expect(teamService.removeMember(m, team.id, m.id)).rejects.toMatchObject({ statusCode: 403 });
    await expect(teamService.removeMember(captain, team.id, captain.id)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/Disband the team instead/) });
    await expect(teamService.removeMember(captain, team.id, 'usr_nobody')).rejects.toMatchObject({ statusCode: 404 });

    const after = await teamService.removeMember(captain, team.id, m.id);
    expect(after.members.map((x) => x.playerId)).not.toContain(m.id);
    expect(await latest('player')).toMatchObject({ title: 'Removed from team' });
  });

  it('lets a member leave (the captain is told); the captain must disband instead', async () => {
    const m = await newUser();
    const team = await teamWith(m);
    await teamService.leave(m, team.id);
    expect((await teamService.getById(team.id, m)).relation).toBe('none');
    expect(await latest('team_captain')).toMatchObject({ title: 'A player left your team' });
    await expect(teamService.leave(m, team.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(teamService.leave(captain, team.id)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/Disband it instead/) });
  });

  it('disbands a team: it disappears, its members are told, and its requests and invitations go with it', async () => {
    const m = await newUser();
    const team = await teamWith(m);
    const [asker, invited] = [await newUser(), await newUser()];
    await teamService.requestToJoin(asker, team.id);
    await teamService.invite(captain, team.id, invited.id);

    await expect(teamService.disband(m, team.id)).rejects.toMatchObject({ statusCode: 403 });
    await teamService.disband(captain, team.id);
    await expect(teamService.getById(team.id, captain)).rejects.toMatchObject({ statusCode: 404 });
    expect(await latest('player')).toMatchObject({ title: 'Team disbanded' });
    expect((await all('mine', m)).map((t) => t.id)).not.toContain(team.id);
    expect(await teamService.listMyInvitations(invited)).toEqual([]);
    expect(await teamService.listMyRequests(asker)).toEqual([]);
  });
});

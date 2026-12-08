import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** With "ai" live, every AI feature goes through the Matchify backend (never straight to the AI service). */
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;
let ai: typeof import('@/services/aiService').aiService;

beforeAll(async () => {
  vi.stubEnv('VITE_LIVE_MODULES', 'auth,venues,bookings,people,community,reports,pricing,staff,ai');
  vi.resetModules();
  fetchMock = vi.fn(async () => respond({}));
  vi.stubGlobal('fetch', fetchMock);
  ai = (await import('@/services/aiService')).aiService;
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return { url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined };
};

describe('live AI', () => {
  it('player features', async () => {
    await ai.recommendations({ lat: 33.7, lng: 73.05 });
    expect(lastCall().url).toBe('/api/ai/recommendations?lat=33.7&lng=73.05');
    await ai.slotSuggestions();
    expect(lastCall().url).toBe('/api/ai/slot-suggestions');
    await ai.alternatives('12');
    expect(lastCall().url).toBe('/api/ai/alternatives?slot_id=12');
    await ai.injuryRisk('12');
    expect(lastCall().url).toBe('/api/ai/injury-risk?slot_id=12');
    ai.track('alternative', 'booked');
    await vi.waitFor(() => expect(lastCall()).toMatchObject({ url: '/api/ai/events', method: 'POST', body: { kind: 'alternative', action: 'booked' } }));
  });

  it('owner features', async () => {
    await ai.noShow(['5', '6']);
    expect(lastCall().url).toBe('/api/ai/no-show?booking_ids=5%2C6');
    const calls = fetchMock.mock.calls.length;
    expect(await ai.noShow([])).toEqual([]);
    expect(fetchMock.mock.calls.length).toBe(calls); // nothing to ask
    await ai.demand('3', 7);
    expect(lastCall().url).toBe('/api/ai/demand?ground_id=3&days=7');
  });

  it('matches and rivals', async () => {
    await ai.suggestedPlayers('9');
    expect(lastCall().url).toBe('/api/matches/9/suggested-players');
    await ai.invite('9', '44');
    expect(lastCall()).toMatchObject({ url: '/api/matches/9/invitations', method: 'POST', body: { userId: '44' } });
    await ai.answerInvitation('3', 'accepted');
    expect(lastCall()).toMatchObject({ url: '/api/matches/invitations/3', method: 'PATCH', body: { status: 'accepted' } });
    await ai.withdrawInvitation('3');
    expect(lastCall()).toMatchObject({ url: '/api/matches/invitations/3', method: 'DELETE' });
    await ai.challenge('1', '2', ['50', '51'], 'Rematch?');
    expect(lastCall()).toMatchObject({ url: '/api/rivals/challenges', method: 'POST', body: { teamId: '1', rivalTeamId: '2', slotIds: ['50', '51'], message: 'Rematch?' } });
    await ai.actOnChallenge('7', { action: 'result', myScore: 3, rivalScore: 2 });
    expect(lastCall()).toMatchObject({ url: '/api/rivals/challenges/7', method: 'PATCH', body: { action: 'result', myScore: 3, rivalScore: 2 } });
    await ai.setRivalOptIn(false);
    expect(lastCall()).toMatchObject({ url: '/api/rivals/opt-in', method: 'PUT', body: { optIn: false } });
  });

  it('assistant and support', async () => {
    await ai.ask('hi', null);
    expect(lastCall()).toMatchObject({ url: '/api/assistant/messages', method: 'POST', body: { message: 'hi' } });
    await ai.feedback('8', false);
    expect(lastCall()).toMatchObject({ url: '/api/assistant/messages/8/feedback', method: 'PATCH', body: { helpful: false } });
    await ai.handoff('2', 'payment', 'charged twice');
    expect(lastCall()).toMatchObject({ url: '/api/assistant/handoff', method: 'POST', body: { conversationId: '2', category: 'payment', details: 'charged twice' } });
    await ai.tickets('open');
    expect(lastCall().url).toBe('/api/support/tickets?status=open');
    await ai.updateTicket('4', 'resolved', 'Done now');
    expect(lastCall()).toMatchObject({ url: '/api/support/tickets/4', method: 'PATCH', body: { status: 'resolved', note: 'Done now' } });
    await ai.labelQuestion('5', 'pricing');
    expect(lastCall()).toMatchObject({ url: '/api/admin/assistant/questions/5', method: 'PATCH', body: { intent: 'pricing' } });
    await ai.retrain();
    expect(lastCall()).toMatchObject({ url: '/api/ai/retrain', method: 'POST' });
  });

  it('never calls an AI service URL directly', () => {
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('/api/'))).toBe(true);
  });
});

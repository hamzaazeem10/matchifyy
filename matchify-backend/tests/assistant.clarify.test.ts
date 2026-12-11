// Phase 5.4: "which day?" and the other questions back, through the real guest and signed-in endpoints and planner, sent
// as the chat widget sends them (a button's text is the next message; the reply's language and topic go back unchanged).
// Local test database only; no language model is called.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, weekdayOf } from '../src/assistant/dates.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().replace(/[^a-z]/g, '').slice(0, 6) || 'qzx';
const ARENA = `Weekend Arena ${tag}`; // futsal: a slot on Friday at 18:00 and on Saturday at 20:00
const TWIN_N = `Twin Court ${tag} North`;
const TWIN_S = `Twin Court ${tag} South`;
let owner: Session;
let admin: Session;
let today = '';
let friday = '';
let saturday = '';
const id: Record<string, string> = {};
const courtOf: Record<string, string> = {};
const MAX = 500; // the API's message limit (routes.ts)

async function venue(key: string, name: string) {
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name, description: '', address: 'Main Road', city: 'Gulberg, Lahore', phone: '051 1112222', email: 'v@v.pk', sportIds: ['sport_futsal'], status: 'active' });
  expect(g.status).toBe(201);
  id[key] = g.body.id;
  const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: g.body.id, name: `Pitch ${key}`, sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2500', description: '', status: 'active' });
  courtOf[key] = c.body.id;
  expect((await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
}
async function slot(key: string, date: string, hour: number) {
  const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtOf[key], date, start_time: `${hour}:00`, end_time: `${hour + 1}:00`, price: 2500 });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
}
const next = (day: number) => addDays(today, (day - weekdayOf(today) + 7) % 7);

beforeAll(async () => {
  [owner, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  today = (await pool.query<{ d: string }>(`SELECT to_char(app_now()::date, 'YYYY-MM-DD') AS d`)).rows[0]!.d;
  friday = next(5);
  saturday = next(6);
  await venue('arena', ARENA);
  await venue('north', TWIN_N);
  await venue('south', TWIN_S);
  await slot('arena', friday, 18);
  await slot('arena', saturday, 20);
  // On a Saturday, "Saturday" is today and Friday is six days on, so "from Friday to Saturday" ends the day after that
  // Friday: give it the same 8 PM slot, or the span test fails every Saturday.
  if (addDays(friday, 1) !== saturday) await slot('arena', addDays(friday, 1), 20);
  await slot('south', addDays(today, 1), 19);
});

interface Action { label: string; say?: string; path?: string }
interface Turn { text: string; actions: Action[]; topic: Record<string, unknown>; language: string; lookups: string[] }

/** A visitor's chat as the widget runs it. */
function widget() {
  const shown: { sender: string; text: string }[] = [];
  let language: string | undefined;
  let topic: unknown;
  return {
    async send(message: string): Promise<Turn> {
      expect(message.length, 'what the widget sends must fit the API limit').toBeLessThanOrEqual(MAX);
      const history = shown.slice(-6).map((m) => ({ role: m.sender, content: m.text }));
      const r = await request(app).post('/api/assistant/guest/messages').send({ message, history, language, topic });
      expect(r.status, `${message}: ${JSON.stringify(r.body)}`).toBe(200);
      shown.push(...r.body.messages);
      language = r.body.language;
      topic = r.body.topic ?? undefined;
      const a = r.body.messages[1];
      return { text: a.text, actions: a.actions ?? [], topic: r.body.topic ?? {}, language: r.body.language, lookups: r.body.retrieval?.lookups ?? [] };
    },
  };
}
const FRI_SLOT = /6:00 PM/;
const SAT_SLOT = /8:00 PM/;

describe('“Friday or Saturday?”: asks, waits, then looks the chosen day up', () => {
  it('English: both days offered; Saturday picked; “the other day”; “Saturday at the same venue”', async () => {
    const w = widget();
    const ask = await w.send(`Is ${ARENA} free on Friday or Saturday?`);
    expect(ask.text).toMatch(/^Which day do you mean: Friday .+ or Saturday .+\?$/);
    expect(ask.actions.map((a) => a.label)).toEqual([expect.stringMatching(/^Friday/), expect.stringMatching(/^Saturday/)]);
    expect(ask.lookups).not.toContain('availability'); // nothing assumed before the user chooses
    expect(ask.topic).toMatchObject({ groundId: id.arena, ask: 'slots', days: [friday, saturday] });
    expect(ask.text).not.toMatch(FRI_SLOT);

    const sat = await w.send(ask.actions[1]!.say!);
    expect(sat.lookups).toContain('availability');
    expect(sat.text).toMatch(new RegExp(`^Open slots for ${ARENA} on Saturday`));
    expect(sat.text).toMatch(SAT_SLOT);
    expect(sat.text).not.toMatch(FRI_SLOT);
    expect(sat.topic).toMatchObject({ groundId: id.arena, from: saturday, to: saturday, days: [friday, saturday] });

    const other = await w.send('What about the other day?');
    expect(other.lookups).toContain('availability');
    expect(other.text).toMatch(new RegExp(`^Open slots for ${ARENA} on Friday`));
    expect(other.text).toMatch(FRI_SLOT);
    expect(other.text).not.toMatch(SAT_SLOT);

    const same = await w.send('Is Saturday available at the same venue?');
    expect(same.text).toMatch(new RegExp(`^Open slots for ${ARENA} on Saturday`));
    expect(same.text).toMatch(SAT_SLOT);
  });

  it('Roman Urdu: “Friday ya Saturday?” → Friday', async () => {
    const w = widget();
    const ask = await w.send(`${ARENA} Friday ya Saturday ko khali hai?`);
    expect(ask.language).toBe('ur-roman');
    expect(ask.text).toMatch(/^Kaunsa din: .+ ya .+\?$/);
    expect(ask.actions).toHaveLength(2);
    const fri = await w.send(ask.actions[0]!.say!);
    expect(fri.language).toBe('ur-roman');
    expect(fri.text).toMatch(FRI_SLOT);
    expect(fri.text).not.toMatch(SAT_SLOT);
    expect(fri.topic).toMatchObject({ from: friday });
  });

  it('Urdu: “جمعہ یا ہفتہ؟” → ہفتہ (typed, not pressed)', async () => {
    const w = widget();
    const ask = await w.send(`کیا ${ARENA} جمعہ یا ہفتہ کو خالی ہے؟`);
    expect(ask.language).toBe('ur');
    expect(ask.text).toMatch(/^کون سا دن: .+ یا .+؟$/);
    expect(ask.actions.map((a) => a.label)).toEqual([expect.stringMatching(/جمعہ/), expect.stringMatching(/ہفتہ/)]);
    const sat = await w.send('ہفتہ');
    expect(sat.language).toBe('ur');
    expect(sat.lookups).toContain('availability');
    expect(sat.text).toContain(ARENA);
    expect(sat.text).toMatch(SAT_SLOT);
    expect(sat.text).not.toMatch(FRI_SLOT);
  });

  it('“the other day” with no days offered earlier asks instead of guessing', async () => {
    const w = widget();
    await w.send(`Is ${ARENA} free tomorrow?`);
    const r = await w.send('What about the other day?');
    expect(r.text).toMatch(/^Which day do you mean\?/);
    expect(r.lookups).not.toContain('availability');
  });

  it('a stale button (its day has passed) says so and looks nothing up for it', async () => {
    const w = widget();
    const ask = await w.send(`Is ${ARENA} free on Friday or Saturday?`);
    const stale = ask.actions[0]!.say!.replace(friday, addDays(today, -2));
    const r = await w.send(stale);
    expect(r.text).toMatch(/has already passed/);
    expect(r.text).not.toMatch(FRI_SLOT);
  });

  it('a forged topic (impossible or past days) is ignored: “the other day” asks', async () => {
    const r = await request(app)
      .post('/api/assistant/guest/messages')
      .send({ message: 'What about the other day?', topic: { groundId: id.arena, ask: 'slots', from: saturday, days: ['2026-13-45', 'not-a-day', addDays(today, -3), saturday, "2026-12-12'; DROP TABLE users;--"] } });
    expect(r.status).toBe(200);
    expect(r.body.messages[1].text).toMatch(/^Which day do you mean\?/);
    expect(r.body.retrieval.lookups).not.toContain('availability');
  });

  it('a day word inside a venue’s name is not a day (“Weekend Arena” is not this weekend)', async () => {
    const w = widget();
    const r = await w.send(`Is ${ARENA} free?`);
    expect(r.text).toMatch(new RegExp(`^Open slots for ${ARENA} on `));
    // The coming seven days (the default), so Friday's slot is in it; "this weekend" would have left it out.
    expect(r.text).toMatch(FRI_SLOT);
    expect(r.topic).toMatchObject({ from: today, to: addDays(today, 6) });
  });

  it('“morning or evening?” asks which; the evening button finds the evening slot', async () => {
    const w = widget();
    const ask = await w.send(`Is ${ARENA} free on Saturday, morning or evening?`);
    expect(ask.text).toMatch(/^Which time do you mean: 6:00 AM – 12:00 PM or 5:00 PM – 9:00 PM\?$/);
    expect(ask.lookups).not.toContain('availability');
    const evening = await w.send(ask.actions[1]!.say!);
    expect(evening.lookups).toContain('availability');
    expect(evening.text).toMatch(SAT_SLOT);
    const morning = await w.send(ask.actions[0]!.say!); // an older button: still means the morning
    expect(morning.text).toMatch(/^No open slots/);
  });

  it('“kal ya parson?” (Roman Urdu) asks which day', async () => {
    const w = widget();
    const ask = await w.send(`${ARENA} kal ya parson khali hai?`);
    expect(ask.text).toMatch(/^Kaunsa din: .+ ya .+\?$/);
    expect(ask.topic.days).toEqual([addDays(today, 1), addDays(today, 2)]);
  });

  it('a span is answered as one range, without asking', async () => {
    const w = widget();
    const r = await w.send(`Is ${ARENA} free from Friday to Saturday?`);
    expect(r.text).toMatch(new RegExp(`^Open slots for ${ARENA} on `));
    expect(r.text).toMatch(FRI_SLOT);
    expect(r.text).toMatch(SAT_SLOT);
  });
});

describe('a button’s message always fits the 500-character limit, and still means the same thing', () => {
  const pad = (s: string) => `${s} ${'Please, I really need to know this for our team because we play every week and want a good court. '.repeat(6)}`.slice(0, 495);

  it('a long “Friday or Saturday?” question: each day button is under the limit and picks that day', async () => {
    const w = widget();
    const long = pad(`Is ${ARENA} free on Friday or Saturday?`);
    expect(long.length).toBeGreaterThan(480);
    const ask = await w.send(long);
    expect(ask.actions).toHaveLength(2);
    for (const a of ask.actions) expect(a.say!.length).toBeLessThanOrEqual(MAX);
    const sat = await w.send(ask.actions[1]!.say!);
    expect(sat.text).toContain(ARENA);
    expect(sat.text).toMatch(SAT_SLOT);
    expect(sat.text).not.toMatch(FRI_SLOT);
  });

  it('a long question that fits two venues: each venue button is under the limit and keeps the question', async () => {
    const w = widget();
    const ask = await w.send(pad(`Twin Court ${tag} slots tomorrow?`));
    expect(ask.text).toMatch(/^More than one venue matches/);
    for (const a of ask.actions) expect(a.say!.length).toBeLessThanOrEqual(MAX);
    const south = await w.send(ask.actions.find((a) => a.label === TWIN_S)!.say!);
    expect(south.topic.groundId).toBe(id.south);
    expect(south.lookups).toContain('availability');
    expect(south.text).toMatch(new RegExp(`^Open slots for ${TWIN_S}`));
    expect(south.text).toMatch(/7:00 PM/);
  });

  it('a long question with an hour that could be morning or evening: each time button is under the limit', async () => {
    const w = widget();
    const ask = await w.send(pad(`Is ${ARENA} free on Saturday at 8?`));
    expect(ask.text).toMatch(/^Morning or evening/);
    for (const a of ask.actions) expect(a.say!.length).toBeLessThanOrEqual(MAX);
    const evening = await w.send(ask.actions.find((a) => /PM/.test(a.label))!.say!);
    expect(evening.text).toContain(ARENA);
    expect(evening.text).toMatch(SAT_SLOT);
  });
});

describe('signed in: the same questions back, with the topic kept by the server', () => {
  it('“Friday or Saturday?” → the Saturday button → “the other day”', async () => {
    const player = await register(uniqueUser());
    const send = async (message: string, conversationId: string | null) => {
      const r = await request(app).post('/api/assistant/messages').set(as(player)).send({ message, conversationId });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return { id: r.body.conversationId as string, reply: r.body.messages.at(-1) as { text: string; actions?: Action[] } };
    };
    const ask = await send(`Is ${ARENA} free on Friday or Saturday?`, null);
    expect(ask.reply.text).toMatch(/^Which day do you mean/);
    const sat = await send(ask.reply.actions![1]!.say!, ask.id);
    expect(sat.reply.text).toMatch(SAT_SLOT);
    const other = await send('What about the other day?', ask.id);
    expect(other.reply.text).toMatch(FRI_SLOT);
    expect(other.reply.text).not.toMatch(SAT_SLOT);
  });
});

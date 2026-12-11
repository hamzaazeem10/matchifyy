// Phase 5.3: the conversations from the frontend integration audit, sent exactly as the chat widget sends them (the
// last six messages as history, and the language and topic of the previous reply sent back unchanged), through the
// real guest endpoint and planner. Local test database only; no language model is called.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser, fitCapacity } from './helpers.js';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().replace(/[^a-z]/g, '').slice(0, 5) || 'qz';
const KICKOFF = `Kickoff Arena ${tag}`; // Clifton, Karachi: futsal 2,500 + badminton 1,500
const SEABREEZE = `Sea Breeze Futsal ${tag}`; // DHA, Karachi: futsal 3,500
const CAPITAL = `Capital Cricket ${tag}`; // F-9, Islamabad: cricket 6,000 + badminton 1,800
const NETS = `Clifton Nets ${tag}`; // Clifton, Karachi: cricket 1,200 only (must never appear in a futsal list)
let owner: Session;
let admin: Session;
let tomorrow = '';
const id: Record<string, string> = {};
const courtOf: Record<string, string> = {};

async function venue(key: string, name: string, city: string, courts: [string, string, number][]) {
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name, description: '', address: 'Main Road', city, phone: '051 1112222', email: 'v@v.pk', sportIds: courts.map((c) => c[1]), status: 'active' });
  expect(g.status).toBe(201);
  id[key] = g.body.id;
  for (const [n, sport, price] of courts) {
    const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: g.body.id, name: n, sportId: sport, courtType: 'Turf', isIndoor: 'indoor', capacity: fitCapacity(sport), pricePerHour: String(price), description: '', status: 'active' });
    courtOf[`${key}:${sport}`] = c.body.id;
  }
  expect((await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
}
const slotAt = async (key: string, sport: string, hour: number) => {
  const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtOf[`${key}:${sport}`], date: tomorrow, start_time: `${hour}:00`, end_time: `${hour + 1}:00`, price: 2000 });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
};

beforeAll(async () => {
  [owner, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser())]);
  // These conversations list every venue in a city or sport, so venues left by test files that ran earlier in the
  // shared database are unlisted first: the lists must hold only this file's four.
  await pool.query('UPDATE grounds SET is_active = false WHERE owner_id <> $1 AND is_active', [owner.user.id]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  tomorrow = (await pool.query<{ d: string }>(`SELECT to_char(app_now()::date + 1, 'YYYY-MM-DD') AS d`)).rows[0]!.d;
  await venue('kickoff', KICKOFF, 'Clifton, Karachi', [['Futsal A', 'sport_futsal', 2500], ['Shuttle A', 'sport_badminton', 1500]]);
  await venue('seabreeze', SEABREEZE, 'DHA, Karachi', [['Futsal B', 'sport_futsal', 3500]]);
  await venue('capital', CAPITAL, 'F-9, Islamabad', [['Pitch 1', 'sport_cricket', 6000], ['Shuttle C', 'sport_badminton', 1800]]);
  await venue('nets', NETS, 'Clifton, Karachi', [['Net 1', 'sport_cricket', 1200]]);
  await slotAt('kickoff', 'sport_futsal', 18);
  await slotAt('kickoff', 'sport_badminton', 20);
  await slotAt('seabreeze', 'sport_futsal', 19);
  await slotAt('capital', 'sport_cricket', 10);
  await slotAt('capital', 'sport_badminton', 18);
  await slotAt('nets', 'sport_cricket', 16);
});

interface Msg { id: string; sender: 'user' | 'assistant'; text: string; actions?: { label: string; say?: string; path?: string }[] }
interface Turn { text: string; actions: Msg['actions']; topic: Record<string, unknown>; language: string; lookups: string[]; messages: Msg[] }

/** A visitor's chat as the widget runs it: shown messages, last six as history, the reply's language and topic sent back. */
function widget() {
  const shown: Msg[] = [];
  let language: string | undefined;
  let topic: unknown;
  return {
    shown,
    async send(message: string): Promise<Turn> {
      const history = shown.slice(-6).map((m) => ({ role: m.sender, content: m.text }));
      const r = await request(app).post('/api/assistant/guest/messages').send({ message, history, language, topic });
      expect(r.status, message).toBe(200);
      shown.push(...r.body.messages);
      language = r.body.language;
      topic = r.body.topic ?? undefined;
      return { text: r.body.messages[1].text, actions: r.body.messages[1].actions, topic: r.body.topic ?? {}, language: r.body.language, lookups: r.body.retrieval?.lookups ?? [], messages: r.body.messages };
    },
    async chain(lines: string[]) {
      const out: Turn[] = [];
      for (const l of lines) out.push(await this.send(l));
      return out;
    },
  };
}
/** The numbered list in a reply: position -> venue name. */
const listed = (reply: string) => [...reply.matchAll(/\n(\d)\. (.+?) \(/g)].map((m) => m[2]!);

/** What the chat shows after a conversation: every message once, each question followed by its answer. */
function expectCleanTranscript(shown: Msg[], lines: string[]) {
  expect(shown).toHaveLength(lines.length * 2);
  expect(shown.filter((m) => m.sender === 'user').map((m) => m.text)).toEqual(lines);
  expect(shown.map((m) => m.sender)).toEqual(lines.flatMap(() => ['user', 'assistant']));
  expect(new Set(shown.map((m) => m.id)).size).toBe(shown.length);
}

describe('the audit conversations, as the chat widget sends them', () => {
  it('English: all grounds → cheapest → second one tomorrow → badminton instead → first one’s price', async () => {
    const lines = ['Show me all available grounds.', 'Which one is cheapest?', 'Is the second one available tomorrow?', 'What about badminton instead?', 'How much does the first one cost?'];
    const w = widget();
    const [all, cheapest, second, badminton, first] = await w.chain(lines);
    expectCleanTranscript(w.shown, lines);
    for (const r of [all!, cheapest!, second!, badminton!, first!]) expect(r.language).toBe('en');

    // 1. "Available grounds": open slots right now, from a live availability lookup.
    expect(all!.text).toMatch(/^Open slots on /);
    expect(all!.lookups).toContain('availability');
    for (const name of [KICKOFF, SEABREEZE, CAPITAL, NETS]) expect(all!.text).toContain(name);

    // 2. Cheapest first, by current court prices; this list is what positions count in from now on.
    expect(cheapest!.text).toMatch(/^Cheapest first/);
    expect(listed(cheapest!.text)).toEqual([NETS, KICKOFF, CAPITAL, SEABREEZE]);
    expect(cheapest!.topic.groundIds).toEqual([id.nets, id.kickoff, id.capital, id.seabreeze]);

    // 3. The second of that list, tomorrow.
    expect(second!.text).toMatch(new RegExp(`^Open slots for ${KICKOFF} on `));
    expect(second!.topic).toMatchObject({ groundId: id.kickoff, from: tomorrow, to: tomorrow });
    expect(second!.lookups).toContain('availability');

    // 4. Badminton at the same venue (it has a badminton court), still tomorrow.
    expect(badminton!.text).toMatch(new RegExp(`^Open slots for Badminton at ${KICKOFF}`));
    expect(badminton!.text).toContain('Shuttle A');
    expect(badminton!.text).not.toContain('Futsal A');

    // 5. "The first one" still counts in the cheapest list: Clifton Nets, which has no badminton court. The badminton
    //    talk doesn't stick to it: the user asked its price and gets it, read now.
    expect(first!.topic.groundId).toBe(id.nets);
    expect(first!.text).toContain(NETS);
    expect(first!.text).toContain('PKR 1,200');
    expect(first!.text).not.toMatch(/no active Badminton/);
    expect(first!.lookups).toContain('prices');
  });

  it('Roman Urdu: Karachi futsal → sab se sasti → doosri wali kal → aur badminton → iski price', async () => {
    const lines = ['Karachi mein futsal grounds dikhao.', 'Sab se sasti konsi hai?', 'Doosri wali kal available hai?', 'Aur badminton?', 'Iski price kya hai?'];
    const w = widget();
    const [list, cheapest, second, badminton, price] = await w.chain(lines);
    expectCleanTranscript(w.shown, lines);
    for (const r of [list!, cheapest!, second!, badminton!, price!]) expect(r.language).toBe('ur-roman');

    expect(list!.topic).toMatchObject({ sport: 'futsal', place: 'Karachi' });
    expect(listed(list!.text)).toEqual([KICKOFF, SEABREEZE]); // the cricket-only Karachi venue is not a futsal ground
    expect(cheapest!.text).toMatch(/^Sab se sasti pehle \(Futsal Karachi\)/);
    expect(listed(cheapest!.text)).toEqual([KICKOFF, SEABREEZE]);

    expect(second!.text).toContain(SEABREEZE);
    expect(second!.text).toContain('Futsal B');
    expect(second!.topic).toMatchObject({ groundId: id.seabreeze, from: tomorrow });

    // Sea Breeze has no badminton: said so, and badminton in Karachi tomorrow instead.
    expect(badminton!.text).toMatch(new RegExp(`^${SEABREEZE} mein is waqt koi active Badminton court nahi`));
    expect(badminton!.text).toContain(KICKOFF);
    expect(badminton!.text).toContain('Shuttle A');
    expect(badminton!.topic.groundId).toBeUndefined();

    // "Iski price": badminton in Karachi, which is Kickoff Arena's court, read now.
    expect(price!.text).toContain('PKR 1,500');
    expect(price!.text).toContain(KICKOFF);
    expect(price!.lookups).toContain('prices');
  });

  it('Urdu: کراچی فٹسل → سب سے سستا → دوسری والی کل → بیڈمنٹن → اس کی قیمت', async () => {
    const lines = ['کراچی میں فٹسل گراؤنڈ دکھائیں۔', 'سب سے سستا کون سا ہے؟', 'دوسری والی کل دستیاب ہے؟', 'بیڈمنٹن کا کیا؟', 'اس کی قیمت کیا ہے؟'];
    const w = widget();
    const [list, cheapest, second, badminton, price] = await w.chain(lines);
    expectCleanTranscript(w.shown, lines);
    for (const r of [list!, cheapest!, second!, badminton!, price!]) expect(r.language).toBe('ur');

    // "فٹسل" (the shorter spelling) is futsal: the list is futsal venues only.
    expect(list!.topic).toMatchObject({ sport: 'futsal', place: 'Karachi' });
    expect(list!.text).toMatch(/^منظور شدہ سہولیات \(Futsal Karachi\)/);
    expect(listed(list!.text)).toEqual([KICKOFF, SEABREEZE]);
    expect(cheapest!.text).toMatch(/^سب سے سستی پہلے \(Futsal Karachi\)/);

    expect(second!.text).toContain(SEABREEZE);
    expect(second!.topic).toMatchObject({ groundId: id.seabreeze, from: tomorrow });
    expect(second!.lookups).toContain('availability');

    expect(badminton!.text).toMatch(new RegExp(`^${SEABREEZE} میں اس وقت کوئی فعال Badminton کورٹ نہیں`));
    expect(badminton!.text).toContain('Shuttle A');

    expect(price!.text).toContain('PKR 1,500');
    expect(price!.lookups).toContain('prices');
  });
});

describe('clarification buttons, pressed as the widget presses them (the button’s text is sent as the next message)', () => {
  it('“this venue” after a list asks which; each button names its venue and resolves to it', async () => {
    const w = widget();
    await w.send('Karachi mein futsal grounds dikhao');
    const ask = await w.send('Is this venue open tomorrow?');
    expect(ask.text).toMatch(/^Which one do you mean/);
    expect(ask.actions!.map((a) => a.label)).toEqual([KICKOFF, SEABREEZE]);
    expect(new Set(ask.actions!.map((a) => a.say)).size).toBe(2); // no two buttons send the same thing
    expect(ask.lookups).not.toContain('availability'); // nothing answered before the user chose

    const picked = await w.send(ask.actions![1]!.say!);
    expect(picked.topic.groundId).toBe(id.seabreeze);
    expect(picked.text).toContain(SEABREEZE);
    expect(picked.text).toContain('Futsal B');
    expect(picked.text).not.toContain(KICKOFF);
  });

  it('an old button pressed after another message still means the venue it names', async () => {
    const w = widget();
    await w.send('Karachi mein futsal grounds dikhao');
    const ask = await w.send('Is this venue open tomorrow?');
    await w.send('What are the rules of futsal?'); // the user typed something else instead of choosing
    const late = await w.send(ask.actions![0]!.say!);
    expect(late.topic.groundId).toBe(id.kickoff);
    expect(late.text).toContain(KICKOFF);
    expect(late.lookups).toContain('availability');
  });

  it('a made-up option (edited button text) gets no invented venue, slot or price', async () => {
    const w = widget();
    await w.send('Karachi mein futsal grounds dikhao');
    const r = await w.send(`Nowhere Arena ${tag}: Is this venue open tomorrow?`);
    expect(r.text).not.toMatch(/Nowhere Arena[^\n]*(PKR|\d{1,2}:\d{2})/);
    expect(r.text).not.toMatch(/^Open slots for Nowhere/);
  });
});

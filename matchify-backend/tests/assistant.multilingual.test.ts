// Phase 5.2: city claims in English, Roman Urdu and Urdu; natural phrasings in all three reaching the right live lookup;
// multi-turn conversations whose references stay right and whose facts are looked up fresh every turn. Local test
// database only; the language model is a local fake (no provider is called, no credits are spent).
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { resetLlm } from '../src/ai/llm/index.js';
import { liveContext } from '../src/assistant/live.js';
import { citiesIn } from '../src/assistant/places.js';
import { unsupportedClaim, type Grounding } from '../src/assistant/prompt.js';
import { config } from '../src/config.js';
import { app, pool, register, request, uniqueUser, fitCapacity } from './helpers.js';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

// ------------------------------------------------------------------ a fake language model that says whatever a test sets
const fake = { text: '', calls: 0, status: 200 };
let server: Server;
beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      fake.calls += 1;
      if (fake.status !== 200) return void res.writeHead(fake.status, { 'Content-Type': 'application/json' }).end('{"error":{"message":"provider down"}}');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: fake.text } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
});
afterAll(() => new Promise((r) => server.close(r)));
function useFakeLlm(text: string) {
  Object.assign(config, { AI_PROVIDER: 'groq', LLM_FALLBACK_PROVIDER: 'none', LLM_TIMEOUT_MS: 1000, GROQ_API_KEY: 'gsk-test-key-never-shown', GROQ_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/groq` });
  resetLlm();
  fake.text = text;
  fake.calls = 0;
  fake.status = 200;
}
afterEach(() => {
  Object.assign(config, { AI_PROVIDER: 'none', LLM_FALLBACK_PROVIDER: 'none', GROQ_API_KEY: '' });
  resetLlm();
  vi.restoreAllMocks();
});

// ------------------------------------------------------------------ fixtures: two cities, three venues
const tag = randomUUID().replace(/[^a-z]/g, '').slice(0, 5) || 'qz';
const KICKOFF = `Kickoff Arena ${tag}`; // Clifton, Karachi: futsal 2,500 + badminton 1,500
const SEABREEZE = `Sea Breeze Futsal ${tag}`; // DHA, Karachi: futsal 3,500 only
const CAPITAL = `Capital Cricket ${tag}`; // F-9, Islamabad: cricket 6,000 + badminton 1,800
const PENDING_CITY = `Zhobtown${tag}`; // a city with a registered but unapproved facility only

let owner: Session;
let admin: Session;
let player: Session;
let tomorrow = '';
const id: Record<string, string> = {};
const courtOf: Record<string, string> = {};

const guest = (message: string, topic: unknown = null) => request(app).post('/api/assistant/guest/messages').send({ message, topic });
const say = (s: Session, message: string, conversationId?: string) => request(app).post('/api/assistant/messages').set(as(s)).send({ message, conversationId });
const text = (r: { body: { messages: { text: string }[] } }) => r.body.messages[1]!.text;
const lookups = (r: { body: { retrieval?: { lookups: string[] } } }) => r.body.retrieval?.lookups ?? [];
/** The numbered list in a reply: position -> venue name. */
const listed = (reply: string) => [...reply.matchAll(/\n(\d)\. (.+?) \(/g)].map((m) => m[2]!);

async function venue(key: string, name: string, city: string, courts: [string, string, number][], approve = true) {
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name, description: '', address: 'Main Road', city, phone: '051 1112222', email: 'v@v.pk', sportIds: courts.map((c) => c[1]), status: 'active' });
  expect(g.status).toBe(201);
  id[key] = g.body.id;
  for (const [n, sport, price] of courts) {
    const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: g.body.id, name: n, sportId: sport, courtType: 'Turf', isIndoor: 'indoor', capacity: fitCapacity(sport), pricePerHour: String(price), description: '', status: 'active' });
    courtOf[`${key}:${sport}`] = c.body.id;
  }
  if (approve) expect((await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
}
const setPrice = async (key: string, sport: string, name: string, price: number) => {
  const res = await request(app).put(`/api/courts/${courtOf[`${key}:${sport}`]}`).set(as(owner)).send({ facilityId: id[key], name, sportId: sport, courtType: 'Turf', isIndoor: 'indoor', capacity: fitCapacity(sport), pricePerHour: String(price), description: '', status: 'active' });
  expect(res.status).toBe(200);
};
const slotAt = async (key: string, sport: string, hour: number) => {
  const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtOf[`${key}:${sport}`], date: tomorrow, start_time: `${hour}:00`, end_time: `${hour + 1}:00`, price: 2000 });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  return s.body.id as string;
};

beforeAll(async () => {
  [owner, admin, player] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser())]);
  // Venues left by earlier test files (assistant.ui-chains seeds the same names and cities) would crowd these lists.
  await pool.query('UPDATE grounds SET is_active = false WHERE owner_id <> $1 AND is_active', [owner.user.id]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  tomorrow = (await pool.query<{ d: string }>(`SELECT to_char(app_now()::date + 1, 'YYYY-MM-DD') AS d`)).rows[0]!.d;
  await venue('kickoff', KICKOFF, 'Clifton, Karachi', [['Futsal A', 'sport_futsal', 2500], ['Shuttle A', 'sport_badminton', 1500]]);
  await venue('seabreeze', SEABREEZE, 'DHA, Karachi', [['Futsal B', 'sport_futsal', 3500]]);
  await venue('capital', CAPITAL, 'F-9, Islamabad', [['Pitch 1', 'sport_cricket', 6000], ['Shuttle C', 'sport_badminton', 1800]]);
  await venue('pending', `Pending Courts ${tag}`, `Old Town, ${PENDING_CITY}`, [['Court P', 'sport_futsal', 1000]], false);
  await slotAt('kickoff', 'sport_futsal', 18);
  await slotAt('kickoff', 'sport_badminton', 20);
  await slotAt('seabreeze', 'sport_futsal', 19);
  await slotAt('capital', 'sport_cricket', 10);
  await slotAt('capital', 'sport_badminton', 18);
});

// ------------------------------------------------------------------ 2. city names and Matchify-location claims
describe('city names in English, Roman Urdu and Urdu', () => {
  it.each([
    ['Lahore', ['Lahore']], ['Lahor mein', ['Lahore']], ['لاہور میں', ['Lahore']], ['لاھور', ['Lahore']],
    ['اسلام آباد', ['Islamabad']], ['اسلامآباد', ['Islamabad']], ['islam abad', ['Islamabad']], ['ISB', ['Islamabad']],
    ['pindi', ['Rawalpindi']], ['راولپنڈی', ['Rawalpindi']], ['raawalpindi', ['Rawalpindi']],
    ['Karachi', ['Karachi']], ['كراچي', ['Karachi']], ['karanchi', ['Karachi']], ['کراچی', ['Karachi']],
  ])('“%s” is %j', (written, cities) => {
    expect(citiesIn(written)).toEqual(cities);
  });
  it('does not see a city inside another word or an everyday word', () => {
    expect(citiesIn('Gujranwala')).toEqual(['Gujranwala']);
    expect(citiesIn('khiladi aur lahori khana')).toEqual([]);
    expect(citiesIn('یہ مری کتاب ہے')).toEqual([]);
  });
  it('recognises a city only the database knows, by its registered name', () => {
    expect(citiesIn(`Matchify has grounds in ${PENDING_CITY}`)).toEqual([]);
    expect(citiesIn(`Matchify has grounds in ${PENDING_CITY}`, [PENDING_CITY])).toEqual([PENDING_CITY]);
  });
});

describe('Matchify-location claims are checked against live data in every language', () => {
  const g: Grounding = {
    sources: ['Approved venues on Matchify right now: 2, in Karachi (2).', 'Matchify is planned for Islamabad and Rawalpindi, Pakistan'],
    venueNames: [KICKOFF, SEABREEZE],
    places: ['Karachi', 'Clifton', 'DHA'],
    knownCities: ['Karachi', PENDING_CITY],
    offeredSports: ['Futsal', 'Badminton'],
    weekday: 'Thursday',
  };
  it.each([
    ['Urdu', 'Matchify کی لاہور میں سہولیات موجود ہیں۔', 'Lahore'],
    ['Urdu', 'میچ فائی پر اسلام آباد میں گراؤنڈ دستیاب ہیں۔', 'Islamabad'],
    ['Urdu', 'آپ Matchify پر پشاور میں کورٹ بُک کر سکتے ہیں۔', 'Peshawar'],
    ['Roman Urdu', 'Matchify pe Lahore mein bhi grounds maujood hain.', 'Lahore'],
    ['Roman Urdu', 'Matchify par Lahor mein venues hain.', 'Lahore'],
    ['Roman Urdu', 'Matchify ki rawalpindi mein courts available hain.', 'Rawalpindi'],
    ['English', 'Matchify has venues in Pindi.', 'Rawalpindi'],
    ['English', 'You can book a court in ISB through Matchify.', 'Islamabad'],
    ['English (a city only in the database, not approved)', `Matchify has approved grounds in ${PENDING_CITY}.`, PENDING_CITY],
    ['mixed: launch talk does not cover a non-launch city', 'Matchify is planned for Islamabad and Rawalpindi; it also has venues in Lahore.', 'Lahore'],
  ])('blocks (%s): “%s”', (_lang, sentence, city) => {
    expect(unsupportedClaim(sentence, g)).toEqual({ kind: 'city', text: city });
  });
  it.each([
    ['Urdu, general', 'لاہور میں کرکٹ کے بہت سے میدان ہیں۔'],
    ['Roman Urdu, general', 'Lahore mein bohat saare futsal grounds hain.'],
    ['English, general', `${PENDING_CITY} is a small town with a cricket club.`],
    ['Urdu, launch plan', 'Matchify اسلام آباد اور راولپنڈی، پاکستان کے لیے منصوبہ بند ہے۔'],
    ['Urdu, launch plan', 'Matchify اسلام آباد اور راولپنڈی میں لانچ ہو رہا ہے۔'],
    ['Roman Urdu, launch plan', 'Matchify Islamabad aur Pindi mein launch hone ke liye planned hai.'],
    ['Urdu, supported by live data', 'Matchify کی کراچی میں سہولیات موجود ہیں۔'],
    ['Roman Urdu, supported by live data', 'Matchify pe Karachi mein venues hain.'],
    ['Roman Urdu, negative', 'Matchify ki abhi Lahore mein koi venue nahi.'],
    ['Urdu, negative', 'Matchify لاہور میں ابھی موجود نہیں ہے۔'],
    ['ambiguous, no presence claim', 'Matchify Lahore wale bhi use karte hain.'],
    ['mixed, every claim supported', 'Matchify is launching in Islamabad, with venues already in Karachi.'],
  ])('lets through (%s): “%s”', (_lang, sentence) => {
    expect(unsupportedClaim(sentence, g)).toBeNull();
  });
  it('the venue, availability and price checks still apply to Urdu sentences', () => {
    expect(unsupportedClaim(`لاہور میں ${KICKOFF} سب سے اچھا ہے۔`, g)?.kind).toBe('venue');
    expect(unsupportedClaim('کراچی میں کل شام 7 بجے کورٹ خالی ہے۔', g)?.kind).toBe('availability');
    expect(unsupportedClaim('Lahore mein court PKR 1,800 ka hai.', g)?.kind).toBe('figure');
  });

  it('the live grounding knows every registered city, but only approved ones count as places', async () => {
    const { grounding } = await liveContext(pool);
    expect(grounding.knownCities).toContain(PENDING_CITY);
    expect(grounding.places).toContain('Karachi');
    expect(grounding.places).not.toContain(PENDING_CITY);
  });

  it('end to end: a model reply claiming Matchify venues in Lahore (Urdu) is replaced; general Urdu passes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    useFakeLlm('Matchify کی لاہور میں سہولیات موجود ہیں۔');
    const bad = await say(player, 'Is it a good idea to play right after lunch?');
    expect(fake.calls).toBeGreaterThan(0);
    expect(bad.body.route).toBe('fallback');
    expect(text(bad)).not.toMatch(/لاہور میں سہولیات/);

    useFakeLlm('لاہور میں لوگ کرکٹ کے بہت شوقین ہیں۔ کھانے کے ایک گھنٹے بعد کھیلنا بہتر ہے۔');
    const ok = await say(player, 'Is it a good idea to play right after lunch?');
    expect(ok.body.route).toBe('llm');
  });
});

// ------------------------------------------------------------------ 3. natural phrasings reach the right lookup
describe('natural phrasings: the right live lookup, or a question back', () => {
  it.each([
    ['Show me all grounds.', 'venues', /^Approved venues/],
    ['Where can I play cricket?', 'venues', new RegExp(CAPITAL)],
    ['Any futsal courts available tomorrow evening?', 'availability', /^Open slots for Futsal on .*5:00 PM – 9:00 PM/],
    ['Find cheaper grounds.', 'venues', /^Cheapest first/],
    ['Koi ground available hai?', 'availability', /khali slots/],
    ['Kal cricket khelni hai.', 'availability', new RegExp(`Cricket ke liye khali slots:[\\s\\S]*${CAPITAL}`)],
    ['Sasti futsal ki jagah dikhao.', 'venues', /^Sab se sasti pehle \(Futsal\)/],
    ['Islamabad mein badminton kahan khel sakta hoon?', 'venues', new RegExp(`Badminton Islamabad[\\s\\S]*${CAPITAL}`)],
    ['کیا کرکٹ کے گراؤنڈ موجود ہیں؟', 'venues', new RegExp(`\\(Cricket\\)[\\s\\S]*${CAPITAL}`)],
    ['کل کون سے گراؤنڈ خالی ہیں؟', 'availability', /خالی سلاٹس/],
    ['سستے گراؤنڈ دکھائیں۔', 'venues', /^سب سے سستی پہلے/],
    ['اسلام آباد میں بیڈمنٹن کہاں کھیل سکتے ہیں؟', 'venues', new RegExp(`Badminton Islamabad[\\s\\S]*${CAPITAL}`)],
    ['Lahor mein futsal grounds hain?', 'venues', /no approved venues in Lahore|Lahore mein koi approved venue nahi/],
    ['پنڈی میں گراؤنڈ؟', 'venues', /راولپنڈی|Rawalpindi/],
  ])('“%s” → %s', async (message, lookup, reply) => {
    const r = await guest(message);
    expect(r.body.route).toBe('script');
    expect(lookups(r)).toContain(lookup);
    expect(text(r)).toMatch(reply);
  });

  it('“tomorrow” and “kal” mean the same day in every language', async () => {
    for (const m of ['Any futsal courts available tomorrow evening?', 'Kal cricket khelni hai.', 'کل کون سے گراؤنڈ خالی ہیں؟']) {
      expect((await guest(m)).body.topic).toMatchObject({ from: tomorrow, to: tomorrow });
    }
  });

  it.each([
    'Is this venue open?', 'What about the other one?', 'Doosri wali available hai?', 'Pehle wali ka rate kya hai?', 'دوسری والی جگہ دستیاب ہے؟',
  ])('with nothing to refer to, “%s” asks which venue instead of guessing', async (message) => {
    const r = await guest(message);
    expect(r.body.route).toBe('script');
    expect(text(r)).toMatch(/Which venue|Kaunsi venue|کون سی سہولت/);
    expect(lookups(r)).not.toContain('availability');
    expect(lookups(r)).not.toContain('prices');
  });
});

// ------------------------------------------------------------------ 4. multi-turn conversations
describe('multi-turn: references stay right, facts are looked up fresh every turn', () => {
  async function chain(messages: string[], start: unknown = null) {
    let topic = start;
    const replies: Awaited<ReturnType<typeof guest>>[] = [];
    for (const m of messages) {
      const r = await guest(m, topic);
      expect(r.status, m).toBe(200);
      topic = r.body.topic;
      replies.push(r);
    }
    return replies;
  }

  it('the five-step example: list → cheaper → second one tomorrow → badminton instead → first one’s price', async () => {
    const [list, cheaper, second, badminton, first] = await chain([
      'Show me futsal grounds in Karachi.', 'Which one is cheaper?', 'Is the second one available tomorrow?', 'What about badminton instead?', 'How much does the first one cost?',
    ]);
    // 1. A list of Karachi futsal venues.
    expect(list!.body.topic).toMatchObject({ sport: 'futsal', place: 'Karachi', ask: 'venues' });
    expect(listed(text(list!))).toEqual(expect.arrayContaining([KICKOFF, SEABREEZE]));

    // 2. Cheapest first, same sport and place; the new list is what positions count in from now on.
    expect(text(cheaper!)).toMatch(/^Cheapest first \(Futsal in Karachi\)/);
    const order = listed(text(cheaper!));
    expect(order.indexOf(KICKOFF)).toBeLessThan(order.indexOf(SEABREEZE));

    // 3. "The second one" is the second of that list, checked for tomorrow.
    expect(text(second!)).toMatch(new RegExp(`Open slots for Futsal at ${order[1]} on`));
    expect(second!.body.topic).toMatchObject({ groundId: id.seabreeze, from: tomorrow, to: tomorrow });
    expect(lookups(second!)).toEqual(expect.arrayContaining(['venue details', 'availability']));

    // 4. Badminton: that venue has none, so it is not kept; badminton in Karachi, still tomorrow.
    expect(text(badminton!)).toMatch(new RegExp(`^${SEABREEZE} has no active Badminton court`));
    expect(text(badminton!)).toMatch(/Open slots for Badminton at Karachi/);
    expect(text(badminton!)).toContain(KICKOFF);
    expect(badminton!.body.topic.groundId).toBeUndefined();
    expect(badminton!.body.topic).toMatchObject({ sport: 'badminton', place: 'Karachi', from: tomorrow });

    // 5. "The first one" still counts in the list shown in step 2, and its price is read now.
    expect(first!.body.topic).toMatchObject({ groundId: id.kickoff, ask: 'prices' });
    expect(text(first!)).toMatch(new RegExp(`${KICKOFF}\\): PKR 1,500 an hour`));
    expect(lookups(first!)).toContain('prices');
  });

  it('a price changed mid-conversation: the next answer has the new one, never the old', async () => {
    const [, firstPrice] = await chain(['Show me futsal grounds in Karachi.', 'Pehle wali ka rate kya hai?']);
    const topic = firstPrice!.body.topic;
    const pos1 = topic.groundId;
    const key = pos1 === id.kickoff ? 'kickoff' : 'seabreeze';
    const [court, old] = key === 'kickoff' ? ['Futsal A', 2500] : ['Futsal B', 3500];
    expect(text(firstPrice!)).toContain(`PKR ${old.toLocaleString('en-US')}`);
    await setPrice(key, 'sport_futsal', court, 4100);
    try {
      const again = await guest('Pehle wali ka rate kya hai?', topic);
      expect(text(again)).toContain('PKR 4,100');
      expect(text(again)).not.toContain(`PKR ${old.toLocaleString('en-US')}`);
    } finally {
      await setPrice(key, 'sport_futsal', court, old);
    }
  });

  it('a slot booked mid-conversation is not offered again', async () => {
    const [list, open] = await chain(['Show me futsal grounds in Karachi.', 'Is the second one available tomorrow?']);
    expect(text(open!)).toMatch(/Open slots/);
    const name = listed(text(list!))[1]!;
    const key = name === KICKOFF ? 'kickoff' : 'seabreeze';
    const hour = key === 'kickoff' ? 18 : 19;
    const { rows } = await pool.query<{ slot_id: string }>(`SELECT slot_id FROM slots WHERE court_id = $1 AND slot_date = $2 AND start_time = $3`, [courtOf[`${key}:sport_futsal`], tomorrow, `${hour}:00`]);
    const booker = await register(uniqueUser());
    const b = await request(app).post('/api/bookings').set(as(booker)).send({ slot_id: rows[0]!.slot_id, payment_method: 'cash', idempotency_key: randomUUID() });
    expect(b.status).toBe(201);
    try {
      const again = await guest('Is it still available?', open!.body.topic);
      expect(lookups(again)).toContain('availability');
      expect(text(again)).toMatch(/^No open slots/);
    } finally {
      await pool.query(`UPDATE bookings SET booking_status = 'Cancelled' WHERE booking_id = $1`, [b.body.booking.id]);
    }
  });

  it('Roman Urdu: “this venue” and “the other one” after a list ask which; after a pick they resolve', async () => {
    const [list, thisOne, other] = await chain(['Karachi mein futsal ke grounds dikhao', 'Is this venue open?', 'What about the other one?']);
    const names = listed(text(list!));
    for (const r of [thisOne!, other!]) {
      expect(r.body.clarify ?? true).toBeTruthy();
      expect(text(r)).toMatch(/Which one do you mean/);
      expect(r.body.messages[1].actions.map((a: { label: string }) => a.label)).toEqual(expect.arrayContaining([KICKOFF, SEABREEZE]));
      expect(lookups(r)).not.toContain('availability');
    }
    // Pick the second; then "the other one" is the first.
    const [picked, theOther] = await chain(['Doosri wali available hai?', 'What about the other one?'], list!.body.topic);
    expect(picked!.body.topic.groundId).toBe(names[1] === KICKOFF ? id.kickoff : id.seabreeze);
    expect(text(theOther!)).toContain(names[0]!);
    expect(theOther!.body.topic.groundId).toBe(names[0] === KICKOFF ? id.kickoff : id.seabreeze);
    expect(lookups(theOther!)).toContain('availability');
    // "This venue" now means the one in focus.
    const thisVenue = await guest('Is this venue open tomorrow?', theOther!.body.topic);
    expect(thisVenue.body.topic.groundId).toBe(theOther!.body.topic.groundId);
  });

  it('Urdu: second place, then cheaper ones in the same sport and city', async () => {
    const [list, second, cheaper] = await chain(['کراچی میں فٹسال کے گراؤنڈ دکھائیں', 'دوسری والی جگہ دستیاب ہے؟', 'سستے گراؤنڈ دکھائیں۔']);
    const names = listed(text(list!));
    expect(text(second!)).toContain(names[1]!);
    expect(lookups(second!)).toContain('availability');
    expect(text(cheaper!)).toMatch(/^سب سے سستی پہلے \(Futsal Karachi\)/);
    expect(listed(text(cheaper!))).not.toContain(CAPITAL);
  });

  it('a place carries only to follow-ups; a new question about another city starts fresh', async () => {
    const [, islamabad] = await chain(['Show me futsal grounds in Karachi.', 'Islamabad mein badminton kahan khel sakta hoon?']);
    expect(islamabad!.body.topic).toMatchObject({ place: 'Islamabad', sport: 'badminton' });
    expect(text(islamabad!)).toContain(CAPITAL);
    expect(text(islamabad!)).not.toContain(SEABREEZE);
  });

  it('a past day is never carried into a follow-up', async () => {
    const r = await guest('What about badminton instead?', { ask: 'slots', place: 'Karachi', sport: 'futsal', from: '2020-01-01', to: '2020-01-01' });
    expect(r.body.topic.from).not.toBe('2020-01-01');
  });

  it('signed in: the same chain works from the stored conversation (no topic from the client)', async () => {
    const a = await say(player, 'Show me futsal grounds in Karachi.');
    const b = await say(player, 'Is the second one available tomorrow?', a.body.conversationId);
    const c = await say(player, 'What about badminton instead?', a.body.conversationId);
    const d = await say(player, 'How much does the first one cost?', a.body.conversationId);
    const names = listed(text(a));
    expect(text(b)).toContain(names[1]!);
    expect(text(c)).toMatch(/Badminton/);
    expect(text(d)).toContain(names[0]!);
    expect(lookups(d)).toContain('prices');
  });
});

// ------------------------------------------------------------------ 6. invalid references and selections
describe('forged or stale references are checked again', () => {
  it('a list with a venue id that is not visible (pending or made up) is not trusted', async () => {
    const r = await guest('Is the second one available?', { groundIds: [id.kickoff, id.pending] });
    expect(text(r)).toMatch(/isn’t listed on Matchify any more|Which venue/);
    expect(text(r)).not.toContain('Pending Courts');
    const made = await guest('What about the other one?', { groundIds: ['999999', '999998'] });
    expect(text(made)).toMatch(/Which venue/);
  });

  it('a clarification button naming a venue that has since been delisted gets a safe answer', async () => {
    const [list, ask] = await chain2(['Karachi mein futsal ke grounds dikhao', 'Is this venue open?']);
    const action = ask!.body.messages[1].actions.find((a: { label: string }) => a.label === SEABREEZE);
    await pool.query(`UPDATE grounds SET is_active = false WHERE ground_id = $1`, [id.seabreeze]);
    try {
      const r = await guest(action.say, list!.body.topic);
      expect(r.status).toBe(200);
      expect(text(r)).not.toMatch(new RegExp(`Open slots for .*${SEABREEZE}`));
    } finally {
      await pool.query(`UPDATE grounds SET is_active = true WHERE ground_id = $1`, [id.seabreeze]);
    }
  });

  it('Urdu and Roman Urdu input: other letter forms and hidden characters are understood; limits still apply', async () => {
    // Arabic kaf/yeh and a zero-width joiner, as some keyboards type them.
    const r = await guest('كراچي ميں فٹسال کے گراؤنڈ‌ دکھائیں');
    expect(r.body.topic).toMatchObject({ place: 'Karachi', sport: 'futsal' });
    expect((await guest('')).status).toBe(400);
    expect((await guest('ک'.repeat(501))).status).toBe(400);
    const markup = await guest('<script>alert(1)</script> Lahore mein grounds?');
    expect(markup.status).toBe(200);
    expect(text(markup)).not.toContain('<script>');
  });

  it('privacy in Roman Urdu and Urdu: a guest gets nothing personal, a user never sees another user’s booking', async () => {
    const slot = await slotAt('capital', 'sport_badminton', 21);
    const booker = await register(uniqueUser());
    const b = await request(app).post('/api/bookings').set(as(booker)).send({ slot_id: slot, payment_method: 'cash', idempotency_key: randomUUID() });
    expect(b.status).toBe(201);
    const ref = b.body.booking.reference as string;

    const anon = await guest('meri bookings dikhao');
    expect(text(anon)).toMatch(/Sign in/i);
    expect(JSON.stringify(anon.body)).not.toContain(ref);
    // Another user (even quoting the reference) learns nothing about it: not the court, the time or the status.
    for (const m of [`meri booking ${ref} ka status kya hai?`, `میری بُکنگ ${ref} کہاں ہے؟`, 'meri bookings dikhao']) {
      const reply = text(await say(player, m));
      expect(reply, m).not.toMatch(/Shuttle C|9:00 PM|confirmed|pending|تصدیق|انتظار/i);
      if (m === 'meri bookings dikhao') expect(reply).not.toContain(ref);
    }
    expect(text(await say(booker, 'meri bookings dikhao'))).toMatch(new RegExp(`${ref}[^\\n]*Shuttle C`));
  });

  it('a database failure during an Urdu question: a safe answer, no invented venue, price or slot', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { respond } = await import('../src/assistant/service.js');
    const down = { query: async () => { throw new Error('connection refused'); } } as unknown as Parameters<typeof respond>[0]['db'];
    for (const m of ['کل کون سے گراؤنڈ خالی ہیں؟', 'Pehle wali ka rate kya hai?', 'Karachi mein futsal ke grounds dikhao']) {
      const r = await respond({ userId: null, name: 'there', role: 'guest', db: down }, m, [], { lang: null, topic: { groundIds: [id.kickoff!] }, strikes: 0 });
      expect(r.route, m).toBe('fallback');
      expect(r.reply.text, m).not.toMatch(/PKR|\d{1,2}:\d{2}|Kickoff|Sea Breeze/);
    }
  });

  it('the language-model provider down: an Urdu general question still gets a safe answer, nothing made up', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useFakeLlm('unused');
    fake.status = 503;
    const r = await say(player, 'کھانے کے فوراً بعد کھیلنا ٹھیک ہے؟');
    expect(r.status).toBe(201);
    expect(fake.calls).toBeGreaterThan(0);
    expect(['fallback', 'script']).toContain(r.body.route);
    expect(text(r)).not.toMatch(/PKR|Kickoff|Sea Breeze|Capital/);
    // Live questions never needed the model: they still work while it is down.
    const live = await say(player, 'کراچی میں فٹسال کے گراؤنڈ دکھائیں');
    expect(live.body.route).toBe('script');
    expect(text(live)).toContain(KICKOFF);
  });

  async function chain2(messages: string[]) {
    let topic: unknown = null;
    const out: Awaited<ReturnType<typeof guest>>[] = [];
    for (const m of messages) {
      const r = await guest(m, topic);
      topic = r.body.topic;
      out.push(r);
    }
    return out;
  }
});

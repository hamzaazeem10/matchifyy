// Phase 7: the AI features end to end. Real AI service + backend + Postgres, real browser.
// Usage: node e2e_phase7.cjs <baseUrl> <shotsDir>
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const [base, shots] = process.argv.slice(2);
const psql = (sql) => execSync(`psql -h /var/tmp -p 54329 -U postgres -d ${process.env.E2E_DB || 'mdev'} -qAtc "${sql.replace(/"/g, '\\"')}"`).toString().trim();
const PASSWORD = 'Venue#2026x';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const api = async (path, opts = {}, token) => {
  const res = await fetch(`${base}/api${path}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const post = (path, body, token) => api(path, { method: 'POST', body: JSON.stringify(body) }, token);
async function signIn(page, email) {
  await page.goto(`${base}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
}

(async () => {
  const browser = await chromium.launch();
  const stamp = Date.now() % 1e7;
  const errors = [];
  let phone = 1;
  const watch = (page) => page.on('pageerror', (e) => errors.push(e.message));
  const register = async (name, role) => {
    const email = `p7.${name.split(' ')[0].toLowerCase()}.${stamp}@matchify.pk`;
    const r = await post('/auth/register', { full_name: name, email, phone: `033${phone++}${String(stamp).padStart(7, '0')}`, password: PASSWORD, role });
    if (r.status !== 201) throw new Error(`register ${name}: ${JSON.stringify(r.body)}`);
    return { email, token: r.body.token, id: r.body.user.id };
  };
  const newPage = async (who) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
    const p = await ctx.newPage();
    watch(p);
    await signIn(p, who.email);
    return p;
  };

  // ---------------------------------------------------------------- setup
  const owner = await register('Kamran Owner', 'ground_owner');
  const venue = `P7 Arena ${stamp}`;
  const f = await post('/grounds', { name: venue, description: '', address: 'Jinnah Ave', city: 'Blue Area, Islamabad', phone: '051 2000000', email: 'p7@arena.pk', sportIds: ['sport_futsal'], status: 'active' }, owner.token);
  const fid = f.body.id;
  const court = await post('/courts', { facilityId: fid, name: 'Pitch 1', sportId: 'sport_futsal', courtType: 'Synthetic Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '4000', description: '', status: 'active' }, owner.token);
  const cid = court.body.id;
  psql(`update grounds set approval_status='approved', latitude=33.7100, longitude=73.0600 where ground_id=${fid}`);
  const day = (n) => psql(`select (app_now() + interval '${n} day')::date`);
  const slot = {};
  for (const n of [1, 2, 3]) {
    for (const h of [18, 19, 20, 21]) {
      const s = await post('/slots', { court_id: cid, date: day(n), start_time: `${h}:00`, end_time: `${h + 1}:00`, price: 4000, apply_pricing: false }, owner.token);
      slot[`${n}-${h}`] = s.body.id;
    }
  }
  const pastSlot = (daysAgo, h) => psql(`insert into slots (court_id, slot_date, start_time, end_time, price, status) values (${cid}, app_now()::date - ${daysAgo}, '${h}:00', '${h + 1}:00', 4000, 'Booked') returning slot_id`);
  const pastBooking = (userId, daysAgo, h) => psql(`insert into bookings (user_id, slot_id, booking_status, amount) values (${userId}, ${pastSlot(daysAgo, h)}, 'Completed', 4000) returning booking_id`);

  const zara = await register('Zara Iqbal', 'player');
  const sana = await register('Sana Malik', 'player');
  const heavy = await register('Hamid Heavy', 'player');
  const admin = await register('Nida Admin', 'player');
  psql(`insert into user_roles (user_id, role_id) select ${admin.id}, role_id from roles where role_name='Admin'`);
  for (const p of [zara, sana, heavy]) await post('/wallet/topup', { amount: 30000, idempotency_key: crypto.randomUUID() }, p.token);
  await api('/users/me/sports', { method: 'PUT', body: JSON.stringify([{ sportId: 'sport_futsal', level: 'Intermediate' }]) }, sana.token);
  // Zara's routine: the same weekday and hour as day 2, 19:00, for the last three weeks.
  const dow2 = Number(psql(`select extract(isodow from app_now()::date + 2)`));
  for (const w of [5, 12, 19]) pastBooking(zara.id, w, 19); // 5, 12, 19 days ago = same weekday as day 2
  check('routine lands on day 2’s weekday', Number(psql(`select extract(isodow from app_now()::date - 5)`)) === dow2);
  // Hamid has played a lot this week.
  for (const [d, h] of [[1, 7], [1, 9], [2, 8], [2, 10], [3, 7], [3, 9], [4, 8], [5, 8]]) pastBooking(heavy.id, d, h);

  // ---------------------------------------------------------------- player dashboard
  const zp = await newPage(zara);
  await zp.goto(`${base}/dashboard`);
  const times = zp.getByLabel('Suggested times');
  await times.getByRole('link', { name: /^Book / }).first().waitFor({ timeout: 20000 });
  const sugText = await times.innerText();
  check('suggested times include the usual slot', sugText.includes(venue) && /You usually play/.test(sugText), sugText.slice(0, 160));
  check('training load card shows', await zp.getByLabel('Training load').isVisible());
  await zp.screenshot({ path: `${shots}/p7-1-dashboard.png`, fullPage: true });
  await times.getByRole('link', { name: /^Book / }).first().click();
  await zp.waitForURL(/\/book\//);
  await zp.getByRole('button', { name: 'Continue to review' }).last().waitFor({ timeout: 15000 });
  check('suggestion opens booking with the slot chosen', await zp.getByRole('button', { name: 'Continue to review' }).last().isEnabled());

  // ---------------------------------------------------------------- slot taken -> alternatives
  await zp.goto(`${base}/book/${fid}?court=${cid}&date=${day(1)}&slot=${slot['1-19']}`);
  await zp.getByRole('button', { name: 'Continue to review' }).last().click({ timeout: 15000 });
  await zp.getByRole('checkbox', { name: /cancellation policy/ }).check();
  await zp.getByRole('button', { name: 'Continue to payment' }).click();
  await zp.getByRole('radio', { name: /Matchify wallet/ }).check({ timeout: 15000 });
  const taken = await post('/bookings', { slot_id: slot['1-19'], payment_method: 'wallet', idempotency_key: crypto.randomUUID() }, sana.token);
  check('someone else books the slot first', taken.status === 201);
  await zp.getByRole('button', { name: /^Pay / }).click();
  await zp.getByLabel('Alternatives').waitFor({ timeout: 15000 });
  const alts = await zp.getByLabel('Alternatives').innerText();
  check('alternatives offered when the slot was taken', /Try one of these instead/.test(alts) && alts.includes('Pitch 1'), alts.slice(0, 160));
  await zp.screenshot({ path: `${shots}/p7-2-alternatives.png`, fullPage: true });

  // ---------------------------------------------------------------- heavy week -> rest advice
  const hp = await newPage(heavy);
  await hp.goto(`${base}/book/${fid}?court=${cid}&date=${day(1)}&slot=${slot['1-18']}`);
  await hp.getByRole('button', { name: 'Continue to review' }).last().click({ timeout: 15000 });
  const advice = hp.getByRole('note', { name: 'Rest advice' });
  await advice.waitFor({ timeout: 15000 });
  const adviceText = await advice.innerText();
  check('rest advice before booking a heavy week', /(High|Critical) training load/.test(adviceText), adviceText.slice(0, 120));
  await hp.getByRole('checkbox', { name: /cancellation policy/ }).check();
  if (/Critical/.test(adviceText)) {
    await hp.getByRole('button', { name: 'Continue to payment' }).click();
    check('critical load needs a tick (never a block)', await hp.getByText('Please read the rest advice and tick the box to continue.').isVisible());
    await advice.getByRole('checkbox').check();
  }
  await hp.screenshot({ path: `${shots}/p7-3-rest-advice.png`, fullPage: true });
  await hp.getByRole('button', { name: 'Continue to payment' }).click();
  await hp.getByRole('radio', { name: /Matchify wallet/ }).check({ timeout: 15000 });
  await hp.getByRole('button', { name: /^Pay / }).click();
  await hp.getByText(/Booking (confirmed|requested)|You’re booked|is confirmed/).first().waitFor({ timeout: 15000 });
  check('heavy player can still book', psql(`select count(*) from bookings where user_id=${heavy.id} and slot_id=${slot['1-18']}`) === '1');
  await new Promise((r) => setTimeout(r, 1500));
  check('rest-day notification after booking', Number(psql(`select count(*) from notifications where user_id=${heavy.id} and title in ('Consider a rest day', 'Please take care: heavy week')`)) === 1);

  // ---------------------------------------------------------------- owner: no-show risk and demand
  const zb = await post('/bookings', { slot_id: slot['3-20'], payment_method: 'cash', idempotency_key: crypto.randomUUID() }, zara.token);
  const op = await newPage(owner);
  await op.goto(`${base}/bookings/${zb.body.booking.id}`);
  const risk = op.getByLabel('No-show risk');
  await risk.waitFor({ timeout: 15000 });
  const riskText = await risk.innerText();
  check('owner sees no-show risk with source', /% chance this player doesn’t turn up/.test(riskText) && /no-show model/.test(riskText), riskText.replace(/\n/g, ' ').slice(0, 160));
  await op.screenshot({ path: `${shots}/p7-4-noshow.png` });
  await op.goto(`${base}/analytics`);
  const demand = op.getByLabel('Demand forecast');
  await demand.getByText('Expected bookings', { exact: true }).waitFor({ timeout: 20000 });
  check('demand forecast from the model', await demand.getByText('AI forecast').isVisible());
  check('heat map has cells', (await demand.locator('td[aria-label*="likely to be booked"]').count()) >= 4);
  await demand.scrollIntoViewIfNeeded();
  await op.screenshot({ path: `${shots}/p7-5-demand.png`, fullPage: true });

  // ---------------------------------------------------------------- matches: suggested players and invitations
  const mb = await post('/bookings', { slot_id: slot['2-21'], payment_method: 'wallet', idempotency_key: crypto.randomUUID() }, zara.token);
  const match = await post('/matches', { bookingId: mb.body.booking.id, title: 'Late futsal', skillLevel: 'Intermediate', maxPlayers: 4, description: '' }, zara.token);
  check('match created', match.status === 201, JSON.stringify(match.body).slice(0, 100));
  await zp.goto(`${base}/matches/${match.body.id}`);
  const panel = zp.getByLabel('Suggested players');
  const sanaLink = panel.locator(`a[href="/players/${sana.id}"]`);
  await sanaLink.waitFor({ timeout: 15000 });
  check('organizer sees suggested players with the score breakdown', /Distance \d+% · Skill \d+%/.test(await panel.innerText()));
  await panel.locator('li').filter({ has: zp.locator(`a[href="/players/${sana.id}"]`) }).getByRole('button', { name: 'Invite' }).click();
  await panel.getByText('Waiting', { exact: true }).waitFor({ timeout: 10000 });
  check('invitation sent', psql(`select status from match_invitations where match_id=${match.body.id} and user_id=${sana.id}`) === 'pending');
  await zp.screenshot({ path: `${shots}/p7-6-suggested-players.png`, fullPage: true });
  const sp = await newPage(sana);
  await sp.goto(`${base}/matches`);
  await sp.getByLabel('Invitations').getByRole('link', { name: 'Answer' }).click({ timeout: 15000 });
  await sp.getByRole('button', { name: 'Accept and join' }).click({ timeout: 15000 });
  await sp.getByText('You’re in this match.').waitFor({ timeout: 10000 });
  check('invitee accepts and joins', psql(`select count(*) from match_players where match_id=${match.body.id} and user_id=${sana.id} and player_status='Active'`) === '1');

  // ---------------------------------------------------------------- rivals
  const capA = await register('Ali Captain', 'team_captain');
  const capB = await register('Bilal Captain', 'team_captain');
  const ta = await post('/teams', { name: `Falcons ${stamp}`, sportId: 'sport_futsal', description: '' }, capA.token);
  const tb = await post('/teams', { name: `Hawks ${stamp}`, sportId: 'sport_futsal', description: '' }, capB.token);
  pastBooking(capA.id, 9, 20); // both play here on evenings
  pastBooking(capB.id, 10, 20);
  const played = pastSlot(6, 20);
  psql(`insert into team_challenges (challenger_team_id, challenged_team_id, proposed_by, proposed_slot_ids, chosen_slot_id, status, challenger_score, challenged_score, result_by_team_id, result_confirmed_at) values (${ta.body.id}, ${tb.body.id}, ${capA.id}, ARRAY[${played}]::bigint[], ${played}, 'played', 3, 2, ${ta.body.id}, now())`);
  const ap = await newPage(capA);
  await ap.goto(`${base}/rivals`);
  const rivals = ap.getByLabel('Your rivals');
  await rivals.getByText(`Hawks ${stamp}`).waitFor({ timeout: 15000 });
  const rivText = await rivals.innerText();
  check('rival with head-to-head', /1 won · 0 lost · 0 drawn/.test(rivText) && /Casual rivals/.test(rivText));
  check('rematch suggestion at a shared place', /Suggested rematch at/.test(rivText), rivText.slice(0, 200));
  await ap.screenshot({ path: `${shots}/p7-7-rivals.png`, fullPage: true });
  await rivals.getByRole('button', { name: 'Send challenge' }).click();
  await ap.getByLabel('Challenges').waitFor({ timeout: 15000 });
  const bp = await newPage(capB);
  await bp.goto(`${base}/rivals`);
  const chal = bp.getByLabel('Challenges');
  await chal.getByRole('button', { name: 'Accept' }).click({ timeout: 15000 });
  await bp.getByText(/One of the captains needs to book the court/).waitFor({ timeout: 15000 });
  check('rival accepts the rematch', psql(`select status from team_challenges where challenger_team_id=${ta.body.id} and status <> 'played'`) === 'accepted');

  // ---------------------------------------------------------------- the assistant and support
  await zp.goto(`${base}/dashboard`);
  await zp.getByRole('button', { name: 'Open the Matchify assistant' }).click();
  const chat = zp.getByRole('dialog', { name: 'Matchify assistant' });
  await chat.getByRole('button', { name: 'Show my bookings' }).click({ timeout: 15000 });
  await chat.getByText(/Your next bookings:/).waitFor({ timeout: 15000 });
  check('assistant answers from live data', (await chat.innerText()).includes(venue));
  await chat.getByLabel('Message').fill('mera wallet balance kitna hai');
  await chat.getByRole('button', { name: 'Send' }).click();
  await chat.getByText(/Aap ke wallet mein PKR/).waitFor({ timeout: 15000 });
  check('assistant answers in Roman Urdu', true);
  await chat.getByLabel('Message').fill('the court was dirty and the staff were rude');
  await chat.getByRole('button', { name: 'Send' }).click();
  await chat.getByRole('button', { name: 'Raise a ticket' }).click({ timeout: 15000 });
  await chat.getByLabel('What happened?').fill('Court 1 was dirty and the front desk was rude on Friday.');
  await chat.getByRole('button', { name: 'Send to support' }).click();
  await chat.getByText(/Ticket #\d+ is with our support team \(high priority\)/).waitFor({ timeout: 15000 });
  check('hand-over to support raises a high-priority ticket', true);
  await zp.screenshot({ path: `${shots}/p7-8-assistant.png` });
  const ticketId = psql(`select max(ticket_id) from support_tickets where user_id=${zara.id}`);

  const adp = await newPage(admin);
  await adp.goto(`${base}/support`);
  await adp.getByRole('button', { name: new RegExp(`#${ticketId} `) }).click({ timeout: 15000 });
  const drawer = adp.getByRole('dialog', { name: new RegExp(`#${ticketId} `) });
  await drawer.getByText('Conversation with the assistant').waitFor({ timeout: 15000 });
  check('admin sees the transcript', (await drawer.innerText()).includes('mera wallet balance kitna hai'));
  await drawer.getByLabel('Status').selectOption('resolved');
  await drawer.getByLabel('Reply to the user (required)').fill('We spoke to the facility; it won’t happen again.');
  await adp.getByRole('button', { name: 'Save' }).click();
  await adp.getByText('Ticket resolved').waitFor({ timeout: 10000 });
  check('user told when resolved', psql(`select link from notifications where user_id=${zara.id} and title='Support ticket #${ticketId} resolved'`) === '/support');
  await adp.screenshot({ path: `${shots}/p7-9-support.png` });

  // ---------------------------------------------------------------- admin AI page
  await adp.goto(`${base}/admin/ai`);
  await adp.getByText('AI service connected').waitFor({ timeout: 15000 });
  const aiText = await adp.locator('main').innerText();
  check('admin AI page lists the models with real-data share', /No-show prediction/.test(aiText) && /Real data share/.test(aiText) && /Assistant topics/.test(aiText));
  check('assistant statistics', /Passed to support/.test(aiText));
  await adp.screenshot({ path: `${shots}/p7-10-admin-ai.png`, fullPage: true });
  await adp.getByRole('button', { name: 'Retrain now' }).click();
  await adp.getByText('Retraining started').waitFor({ timeout: 15000 });
  check('retraining starts from the admin page', true);

  // ---------------------------------------------------------------- settings
  await zp.goto(`${base}/settings/notifications`);
  await zp.getByText('Smart suggestions').waitFor({ timeout: 15000 });
  check('smart suggestions can be switched off', true);

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('E2E crashed:', e.message.split('\n').slice(0, 8).join('\n'));
  process.exit(2);
});

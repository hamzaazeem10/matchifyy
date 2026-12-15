// Phase 4: match (create, request, accept, play, attendance, review), team (create, invite, accept),
// league (create, register, draw, result, table). Real backend + Postgres. Usage: node e2e_community.cjs <baseUrl> <shotsDir>
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const [base, shots] = process.argv.slice(2);
const psql = (sql) => execSync(`psql -h /var/tmp -p 54329 -U postgres -d ${process.env.E2E_DB || 'mdev'} -Atc "${sql.replace(/"/g, '\\"')}"`).toString().trim();
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const api = async (path, opts = {}) => {
  const res = await fetch(`${base}/api${path}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const PASSWORD = 'Venue#2026x';
const waitOk = (locator, timeout = 10000) => locator.waitFor({ timeout }).then(() => true, () => false);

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
  let phone = 0;
  const reg = async (tag, role, name) => {
    const r = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: name, email: `${tag}.${stamp}@matchify.pk`, phone: `031${phone++}${String(stamp).padStart(7, '0')}`, password: PASSWORD, role }) });
    if (r.status !== 201) throw new Error(`register ${tag}: ${JSON.stringify(r.body)}`);
    return { ...r.body, email: `${tag}.${stamp}@matchify.pk`, auth: { Authorization: `Bearer ${r.body.token}` } };
  };
  const owner = await reg('own', 'ground_owner', 'Kamran Owner');
  const org = await reg('org', 'player', 'Ali Organizer');
  const joiner = await reg('join', 'player', 'Hina Joiner');
  const capA = await reg('capa', 'team_captain', 'Zain Captain');
  const capB = await reg('capb', 'team_captain', 'Noor Captain');
  const capC = await reg('capc', 'team_captain', 'Umer Captain');

  const venue = `Shalimar Sports ${stamp}`;
  const f = await api('/grounds', { method: 'POST', headers: owner.auth, body: JSON.stringify({ name: venue, description: '', address: 'Street 4', city: 'I-8, Islamabad', phone: '051 3333333', email: 's@s.pk', sportIds: ['sport_futsal'], status: 'active' }) });
  const c = await api('/courts', { method: 'POST', headers: owner.auth, body: JSON.stringify({ facilityId: f.body.id, name: 'Court 1', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' }) });
  psql(`update grounds set approval_status='approved' where ground_id=${f.body.id}`);
  const day = psql(`select (app_now() + interval '2 day')::date`);
  const s = await api('/slots', { method: 'POST', headers: owner.auth, body: JSON.stringify({ court_id: c.body.id, date: day, start_time: '20:00', end_time: '21:00', price: 3000 }) });
  const b = await api('/bookings', { method: 'POST', headers: org.auth, body: JSON.stringify({ slot_id: s.body.id, payment_method: 'cash', idempotency_key: crypto.randomUUID() }) });
  await api(`/bookings/${b.body.booking.id}/confirm`, { method: 'PATCH', headers: owner.auth });

  const ctx = async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    return page;
  };

  // ---------------------------------------------------------------- match: create from the booking
  const orgPage = await ctx();
  await signIn(orgPage, org.email);
  await orgPage.goto(`${base}/matches`);
  await orgPage.getByRole('button', { name: 'Create match' }).first().click({ timeout: 15000 });
  const dialog = orgPage.getByRole('dialog');
  await dialog.getByLabel(/^Booking/).selectOption(String(b.body.booking.id), { timeout: 15000 });
  await dialog.getByLabel('Title').fill('Saturday night futsal');
  await dialog.getByLabel('Total players').fill('6');
  await dialog.getByRole('button', { name: 'Create match' }).click();
  await orgPage.waitForURL(/\/matches\/\d+$/, { timeout: 15000 });
  const matchId = orgPage.url().split('/').pop();
  check('match created from the booking', psql(`select title||'/'||max_players||'/'||creator_id from matches where match_id=${matchId}`) === `Saturday night futsal/6/${org.user.id}`);

  // ---------------------------------------------------------------- another player asks to join; organizer accepts
  const joinPage = await ctx();
  await signIn(joinPage, joiner.email);
  await joinPage.goto(`${base}/matches`);
  // Search for it: older test runs leave many open matches in the dev database, which can push it to a later page.
  await joinPage.getByLabel('Search matches').fill(venue);
  check('the match is listed for other players', await waitOk(joinPage.getByRole('link', { name: /^Saturday night futsal,/ }).first()));
  await joinPage.goto(`${base}/matches/${matchId}`);
  await joinPage.getByRole('button', { name: 'Request to join' }).click({ timeout: 15000 });
  await joinPage.getByText('Request sent').first().waitFor({ timeout: 10000 });
  check('organizer sees the request live', await waitOk(orgPage.getByRole('button', { name: 'Accept Hina Joiner' }), 15000) || (await orgPage.reload(), await waitOk(orgPage.getByRole('button', { name: 'Accept Hina Joiner' }))));
  await orgPage.getByRole('button', { name: 'Accept Hina Joiner' }).click();
  await orgPage.waitForTimeout(1200);
  check('request accepted, player added', psql(`select count(*) from match_players where match_id=${matchId} and player_status='Active'`) === '2');
  await orgPage.screenshot({ path: `${shots}/4-1-match.png`, fullPage: true });

  // ---------------------------------------------------------------- the match is played: attendance and a player review
  // Yesterday evening (a fixed time, so this works at any hour, including just after midnight).
  psql(`update slots set slot_date=(app_now()-interval '1 day')::date, start_time='20:00', end_time='21:00' where slot_id=${s.body.id}`);
  await orgPage.goto(`${base}/matches/${matchId}`);
  const group = orgPage.getByRole('group', { name: 'Attendance for Hina Joiner' });
  await group.getByRole('button', { name: 'Present' }).click({ timeout: 15000 });
  await orgPage.waitForTimeout(1000);
  check('attendance recorded', psql(`select a.attendance_status from attendance a join match_players mp on mp.match_player_id=a.match_player_id where mp.match_id=${matchId} and mp.user_id=${joiner.user.id}`) === 'Present');
  check('organizer’s own row has no attendance buttons', (await orgPage.getByRole('group', { name: 'Attendance for Ali Organizer' }).count()) === 0);

  await orgPage.goto(`${base}/players/${joiner.user.id}`);
  await orgPage.getByRole('button', { name: 'Write a review' }).click({ timeout: 15000 });
  await orgPage.getByLabel('5 stars').locator('xpath=..').click();
  await orgPage.getByLabel('Comment (optional)').fill('Great teammate, on time.');
  await orgPage.getByRole('button', { name: 'Post review' }).click();
  await orgPage.getByText('Great teammate, on time.').first().waitFor({ timeout: 10000 });
  check('player review saved; reliability includes it', psql(`select rating from player_reviews where reviewed_user_id=${joiner.user.id}`) === '5' && psql(`select reliability_score from users where user_id=${joiner.user.id}`) === '91.00');
  await orgPage.screenshot({ path: `${shots}/4-2-profile.png`, fullPage: true });

  // ---------------------------------------------------------------- team: create, invite, accept
  const capPage = await ctx();
  await signIn(capPage, capA.email);
  await capPage.goto(`${base}/teams`);
  await capPage.getByRole('button', { name: /Create team/ }).first().click({ timeout: 15000 });
  await capPage.getByLabel(/^Team name/).fill(`Islamabad Eagles ${stamp}`);
  await capPage.getByLabel(/^Sport/).selectOption('sport_futsal');
  await capPage.getByRole('dialog').getByRole('button', { name: 'Create team' }).click();
  await capPage.waitForURL(/\/teams\/\d+$/, { timeout: 15000 });
  const teamA = capPage.url().split('/').pop();
  await capPage.getByRole('button', { name: 'Invite players' }).click();
  // Several "Hina Joiner"s exist from earlier runs: the masked email tells them apart, and an exact email finds one.
  await capPage.getByLabel('Search players').fill('Hina Joiner');
  const hint = `jo•••${String(stamp).slice(-2)}@matchify.pk`;
  await capPage.getByRole('list', { name: 'Search results' }).waitFor({ timeout: 10000 });
  const hints = await capPage.getByRole('list', { name: 'Search results' }).locator('li .text-xs.text-text-faint').allTextContents();
  check('same-name players are told apart', hints.length > 1 && hints.every((h) => /^jo•••\d\d@matchify\.pk$/.test(h)), hints.slice(0, 3).join(', '));
  await capPage.getByLabel('Search players').fill(joiner.email);
  const found = capPage.getByRole('list', { name: 'Search results' }).getByRole('listitem');
  await capPage.waitForFunction(() => document.querySelectorAll('[aria-label="Search results"] li').length === 1, null, { timeout: 10000 });
  check('an exact email finds exactly that player', (await found.count()) === 1);
  await capPage.getByRole('button', { name: `Invite Hina Joiner (${hint})` }).click({ timeout: 10000 });
  await capPage.waitForTimeout(1000);
  check('invitation sent', psql(`select status from team_invitations where team_id=${teamA} and user_id=${joiner.user.id}`) === 'Pending');
  await joinPage.goto(`${base}/teams`);
  await joinPage.getByRole('tab', { name: /Invitations/ }).click({ timeout: 15000 });
  await joinPage.getByRole('button', { name: `Accept invitation to Islamabad Eagles ${stamp}` }).click({ timeout: 15000 });
  await joinPage.waitForTimeout(1200);
  check('player joined the team', psql(`select is_active from team_members where team_id=${teamA} and user_id=${joiner.user.id}`) === 't');

  // ---------------------------------------------------------------- league: owner creates, captains register, draw, result
  const teamB = (await api('/teams', { method: 'POST', headers: capB.auth, body: JSON.stringify({ name: `Rawal Royals ${stamp}`, sportId: 'sport_futsal' }) })).body.id;
  const teamC = (await api('/teams', { method: 'POST', headers: capC.auth, body: JSON.stringify({ name: `Margalla Lions ${stamp}`, sportId: 'sport_futsal' }) })).body.id;
  const ownerPage = await ctx();
  await signIn(ownerPage, owner.email);
  await ownerPage.goto(`${base}/tournaments`);
  await ownerPage.getByRole('button', { name: /Create tournament/ }).first().click({ timeout: 15000 });
  const td = ownerPage.getByRole('dialog');
  await td.getByLabel(/^Tournament name/).fill(`Winter League ${stamp}`);
  await td.getByLabel(/^Facility/).selectOption(String(f.body.id));
  await td.getByLabel(/^Sport/).selectOption('sport_futsal');
  await td.getByLabel('Format').selectOption('league');
  await td.getByLabel('Max teams').selectOption('4');
  await td.getByLabel(/^Start date/).fill(psql(`select (app_now() + interval '5 day')::date`));
  await td.getByLabel(/^End date/).fill(psql(`select (app_now() + interval '9 day')::date`));
  await td.getByRole('button', { name: 'Create tournament' }).click();
  await ownerPage.waitForTimeout(1500);
  const tid = psql(`select tournament_id from tournaments where tournament_name='Winter League ${stamp}'`);
  check('league created', psql(`select tournament_format||'/'||max_teams from tournaments where tournament_id=${tid}`) === 'RoundRobin/4');

  await capPage.goto(`${base}/tournaments/${tid}`);
  await capPage.getByRole('button', { name: /^Register / }).click({ timeout: 15000 });
  await capPage.getByText('Team registered').first().waitFor({ timeout: 10000 });
  await api(`/tournaments/${tid}/teams`, { method: 'POST', headers: capB.auth, body: JSON.stringify({ team_id: teamB }) });
  await api(`/tournaments/${tid}/teams`, { method: 'POST', headers: capC.auth, body: JSON.stringify({ team_id: teamC }) });
  check('three teams registered', psql(`select count(*) from tournament_teams where tournament_id=${tid} and registration_status='Approved'`) === '3');

  await ownerPage.goto(`${base}/tournaments/${tid}`);
  await ownerPage.getByRole('button', { name: 'Close registration & draw fixtures' }).click({ timeout: 15000 });
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Draw fixtures' }).click();
  await ownerPage.getByRole('heading', { name: 'Table' }).waitFor({ timeout: 10000 });
  check('round robin drawn: 3 games for 3 teams', psql(`select count(*) from tournament_matches where tournament_id=${tid}`) === '3');
  await ownerPage.getByRole('button', { name: /^Enter result/ }).first().click();
  const [sa, sb] = await ownerPage.getByRole('dialog').getByRole('spinbutton').all();
  await sa.fill('2');
  await sb.fill('2');
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Save result' }).click();
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Yes, save it' }).click();
  await ownerPage.getByText('Result saved').first().waitFor({ timeout: 10000 });
  check('a draw is saved in a league', psql(`select count(*) from tournament_matches where tournament_id=${tid} and match_status='Completed' and winner_team_id is null and team1_score=2 and team2_score=2`) === '1');
  await ownerPage.waitForTimeout(600);
  await ownerPage.screenshot({ path: `${shots}/4-3-league.png`, fullPage: true });

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('E2E crashed:', e.message.split('\n').slice(0, 8).join('\n'));
  process.exit(2);
});

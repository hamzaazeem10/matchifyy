// Phase 3: owner marks a no-show (player sees it live, score drops), corrects it, player reviews, admin moderates.
// Real backend + Postgres. Usage: node e2e_people.cjs <baseUrl> <shotsDir>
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
  const venue = `Kohsar Courts ${stamp}`;
  const errors = [];
  const reg = (n, role, name) =>
    api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: name, email: `${n}.${stamp}@matchify.pk`, phone: `03${n === 'own' ? '33' : n === 'ply' ? '00' : '45'}${String(stamp).padStart(7, '0')}`, password: PASSWORD, role }) });

  const o = await reg('own', 'ground_owner', 'Bilal Owner');
  const p = await reg('ply', 'player', 'Ayesha Noor');
  const a = await reg('adm', 'player', 'Sana Admin');
  psql(`insert into user_roles (user_id, role_id) select ${a.body.user.id}, role_id from roles where role_name='Admin'`);
  const O = { Authorization: `Bearer ${o.body.token}` };
  const P = { Authorization: `Bearer ${p.body.token}` };
  const f = await api('/grounds', { method: 'POST', headers: O, body: JSON.stringify({ name: venue, description: 'Indoor futsal.', address: 'Street 1', city: 'F-6, Islamabad', phone: '051 2222222', email: 'k@k.pk', sportIds: ['sport_futsal'], status: 'active' }) });
  const c = await api('/courts', { method: 'POST', headers: O, body: JSON.stringify({ facilityId: f.body.id, name: 'Court 1', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2500', description: '', status: 'active' }) });
  psql(`update grounds set approval_status='approved' where ground_id=${f.body.id}`);
  const day = psql(`select (app_now() + interval '2 day')::date`);
  const s = await api('/slots', { method: 'POST', headers: O, body: JSON.stringify({ court_id: c.body.id, date: day, start_time: '18:00', end_time: '19:00', price: 2500 }) });
  const b = await api('/bookings', { method: 'POST', headers: P, body: JSON.stringify({ slot_id: s.body.id, payment_method: 'cash', idempotency_key: crypto.randomUUID() }) });
  const bookingId = b.body.booking.id;
  await api(`/bookings/${bookingId}/confirm`, { method: 'PATCH', headers: O });
  // As if the session was played: it started 2 hours ago.
  psql(`update slots set slot_date=(app_now()-interval '2 hour')::date, start_time=date_trunc('minute', app_now()-interval '2 hour')::time, end_time=date_trunc('minute', app_now()-interval '1 hour')::time where slot_id=${s.body.id}`);
  const ref = `BK-${10000 + Number(bookingId)}`;

  // Player watches their notifications page; owner opens the booking.
  const playerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const player = await playerCtx.newPage();
  player.on('pageerror', (e) => errors.push(e.message));
  await signIn(player, `ply.${stamp}@matchify.pk`);
  await player.goto(`${base}/notifications`);
  await player.getByRole('heading', { name: 'Notifications' }).waitFor({ timeout: 10000 });

  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const owner = await ownerCtx.newPage();
  owner.on('pageerror', (e) => errors.push(e.message));
  await signIn(owner, `own.${stamp}@matchify.pk`);
  await owner.goto(`${base}/bookings/${bookingId}`);
  await owner.getByRole('heading', { name: `Booking ${ref}` }).waitFor({ timeout: 15000 });
  await owner.getByRole('button', { name: 'Mark no-show' }).click({ timeout: 10000 });
  await owner.getByRole('dialog', { name: 'Mark as a no-show?' }).getByRole('button', { name: 'Mark no-show' }).click();
  await owner.getByText('Marked as a no-show').first().waitFor({ timeout: 10000 });
  await owner.waitForTimeout(500);
  await owner.screenshot({ path: `${shots}/3-1-no-show.png` });
  check('no-show saved', psql(`select status from booking_attendance where booking_id=${bookingId}`) === 'Absent');
  check('reliability dropped to 57', psql(`select reliability_score from users where user_id=${p.body.user.id}`) === '57.00');
  check('penalty logged', psql(`select reason||'/'||source from penalty_log where booking_id=${bookingId}`) === 'no_show/owner');

  // The player's open page shows it without a reload (live stream).
  const live = await player.getByText('Marked as a no-show').waitFor({ timeout: 10000 }).then(() => true, () => false);
  check('player sees the notification live, without reloading', live);
  await player.screenshot({ path: `${shots}/3-2-live-notification.png` });

  // Owner corrects it.
  await owner.getByRole('button', { name: 'Mark present' }).click();
  await owner.getByText('Marked present').first().waitFor({ timeout: 10000 });
  check('correction restores the score', psql(`select reliability_score from users where user_id=${p.body.user.id}`) === '83.00');
  const liveFix = await player.getByText('No-show removed').waitFor({ timeout: 10000 }).then(() => true, () => false);
  check('player sees the correction live', liveFix);

  // Player reviews the facility (the session is completed by settlement).
  await player.goto(`${base}/discover/${f.body.id}`);
  await player.getByRole('button', { name: 'Write a review' }).click({ timeout: 15000 });
  await player.getByLabel('4 stars').locator('xpath=..').click();
  await player.getByLabel('Comment (optional)').fill('Clean court and good lights.');
  await player.getByRole('button', { name: 'Post review' }).click();
  await player.getByText('Review posted').waitFor({ timeout: 10000 });
  check('review saved and rating updated', psql(`select rating||'/'||total_reviews from grounds where ground_id=${f.body.id}`) === '4.00/1');
  check('facility page shows the review', await player.getByText('Clean court and good lights.').first().isVisible());
  await player.screenshot({ path: `${shots}/3-3-review.png`, fullPage: true });

  // Admin removes it.
  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const adminPage = await adminCtx.newPage();
  adminPage.on('pageerror', (e) => errors.push(e.message));
  await signIn(adminPage, `adm.${stamp}@matchify.pk`);
  await adminPage.goto(`${base}/admin/reviews`);
  await adminPage.getByLabel('Search reviews').fill(venue);
  const remove = adminPage.getByRole('button', { name: `Remove Ayesha Noor's review of ${venue}` });
  await remove.waitFor({ timeout: 15000 });
  await adminPage.screenshot({ path: `${shots}/3-4-admin-reviews.png` });
  await remove.click();
  await adminPage.getByRole('dialog').getByRole('button', { name: 'Remove review' }).click();
  await adminPage.waitForTimeout(1500);
  check('admin removal recalculates the rating', psql(`select rating||'/'||total_reviews from grounds where ground_id=${f.body.id}`) === '0.00/0');

  // Notification settings: switch booking notifications off in the app.
  await player.goto(`${base}/settings/notifications`);
  await player.waitForTimeout(1500);
  await player.screenshot({ path: `${shots}/3-5-preferences.png`, fullPage: true });

  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('E2E crashed:', e.message.split('\n').slice(0, 6).join('\n'));
  process.exit(2);
});

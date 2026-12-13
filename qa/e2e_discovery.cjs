// Owner lists a venue -> admin approves -> player discovers it. Real backend + Postgres.
// Usage: node e2e_discovery.cjs <baseUrl> <shotsDir>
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

async function registerVia(page, role, name, email, phone) {
  await page.goto(`${base}/register?role=${role}`);
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Phone').fill(phone);
  await page.getByLabel('Password', { exact: true }).fill('Venue#2026x');
  await page.getByLabel('Confirm password').fill('Venue#2026x');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/register'), { timeout: 15000 });
}

(async () => {
  const browser = await chromium.launch();
  const stamp = Date.now() % 1e7;
  const venue = `Margalla Futsal ${stamp}`;
  const errors = [];

  // Owner: set up the venue through the API (the owner screens were covered in Phase 1a's run)
  const ownerEmail = `owner.${stamp}@matchify.pk`;
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Fahad Ahmed', email: ownerEmail, phone: `0333${String(stamp).padStart(7, '0')}`, password: 'Venue#2026x', role: 'ground_owner' }) });
  const ownerAuth = { Authorization: `Bearer ${reg.body.token}` };
  const f = await api('/grounds', { method: 'POST', headers: ownerAuth, body: JSON.stringify({ name: venue, description: 'Floodlit indoor futsal under the Margallas.', address: 'Street 21', city: 'F-6, Islamabad', phone: '051 2870000', email: 'play@margalla.pk', latitude: '33.7290', longitude: '73.0760', sportIds: ['sport_futsal'], status: 'active' }) });
  const c = await api('/courts', { method: 'POST', headers: ownerAuth, body: JSON.stringify({ facilityId: f.body.id, name: 'Main Pitch', sportId: 'sport_futsal', courtType: 'Synthetic Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '4500', description: '', status: 'active' }) });
  const tomorrow = psql(`select (app_now() + interval '1 day')::date`);
  await api('/slots/bulk', { method: 'POST', headers: ownerAuth, body: JSON.stringify({ court_id: c.body.id, start_date: tomorrow, end_date: tomorrow, start_time: '18:00', end_time: '22:00', duration_minutes: 60, price: 4500 }) });

  // Player: not visible yet
  const playerCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const player = await playerCtx.newPage();
  player.on('pageerror', (e) => errors.push(e.message));
  await registerVia(player, 'player', 'Ali Raza', `ali.${stamp}@matchify.pk`, `0300${String(stamp).padStart(7, '0')}`);
  await player.goto(`${base}/discover`);
  await player.getByLabel('Search facilities').fill(venue);
  await player.waitForTimeout(1200);
  check('pending venue is hidden from players', (await player.getByText(venue).count()) === 0);

  // Admin: approve from the admin screen
  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const admin = await adminCtx.newPage();
  admin.on('pageerror', (e) => errors.push(e.message));
  const adminEmail = `admin.${stamp}@matchify.pk`;
  await registerVia(admin, 'player', 'Sana Admin', adminEmail, `0345${String(stamp).padStart(7, '0')}`);
  psql(`insert into user_roles (user_id, role_id) select u.user_id, r.role_id from users u, roles r where u.email='${adminEmail}' and r.role_name='Admin'`);
  // Sign in again so the session carries the new role.
  await adminCtx.clearCookies();
  await admin.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await admin.goto(`${base}/login`);
  await admin.getByLabel('Email').fill(adminEmail);
  await admin.getByLabel('Password', { exact: true }).fill('Venue#2026x');
  await admin.getByRole('button', { name: 'Sign in', exact: true }).click();
  await admin.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  await admin.goto(`${base}/admin/facilities`);
  // Search, so earlier runs' leftover applications on the dev database can't push it to page 2.
  await admin.getByLabel('Search facilities').fill(venue);
  await admin.getByRole('button', { name: `Approve ${venue}` }).waitFor({ timeout: 15000 });
  check('admin sees the application in the queue', true);
  await admin.screenshot({ path: `${shots}/1c-1-admin-queue.png` });
  await admin.getByRole('button', { name: `Approve ${venue}` }).click();
  await admin.waitForTimeout(1500);
  const approval = psql(`select approval_status from grounds where ground_id=${f.body.id}`);
  check('approval saved in Postgres', approval === 'approved', approval);
  const note = psql(`select title from notifications where user_id=(select user_id from users where email='${ownerEmail}') order by notification_id desc limit 1`);
  check('owner gets a notification', note === 'Facility approved', note);

  // Player: now it appears, with real details and availability
  await player.goto(`${base}/discover`);
  await player.getByLabel('Search facilities').fill(venue);
  const card = player.getByRole('link', { name: new RegExp('^' + venue + ',') }).first();
  const visible = await card.waitFor({ timeout: 10000 }).then(() => true, () => false);
  check('approved venue appears in Discover search', visible);
  await player.screenshot({ path: `${shots}/1c-2-discover.png` });
  await card.click();
  await player.getByRole('heading', { name: venue }).waitFor({ timeout: 10000 });
  const info = await player.getByRole('complementary', { name: 'Facility information' }).innerText();
  check('facility page shows hours from real slots', /(Usually|Slot times this week:) 6:00 PM – 10:00 PM/.test(info));
  check('address does not repeat the city', /Street 21, F-6, Islamabad/.test(info) && !/Islamabad, Islamabad/.test(info));
  check('empty amenities card is hidden', !/Amenities/.test(info));
  await player.getByRole('group', { name: 'Choose a date' }).getByRole('button', { name: 'Tomorrow' }).click();
  const avail = player.getByRole('region', { name: 'Main Pitch availability' });
  await avail.getByRole('link', { name: /Book Main Pitch 6:00 PM – 7:00 PM/ }).waitFor({ timeout: 10000 });
  const bookable = await avail.getByRole('link', { name: /^Book Main Pitch/ }).count();
  check('availability lists the 4 open slots', bookable === 4, `${bookable}`);
  await player.screenshot({ path: `${shots}/1c-3-facility.png`, fullPage: true });

  // Owner blocks one slot -> player no longer sees it
  const slots = await api(`/slots?date=${tomorrow}`, { headers: ownerAuth });
  const s19 = slots.body.find((s) => s.court_id === c.body.id && s.start_time === '19:00');
  await api(`/slots/${s19.id}/status`, { method: 'PATCH', headers: ownerAuth, body: JSON.stringify({ status: 'blocked' }) });
  await player.reload();
  await player.getByRole('group', { name: 'Choose a date' }).getByRole('button', { name: 'Tomorrow' }).click();
  await avail.getByRole('link', { name: /Book Main Pitch 6:00 PM – 7:00 PM/ }).waitFor({ timeout: 10000 });
  check('a slot the owner blocks disappears for players', (await avail.getByRole('link', { name: /7:00 PM – 8:00 PM/ }).count()) === 0);

  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('E2E crashed:', e.message.split('\n').slice(0, 6).join('\n'));
  process.exit(2);
});

// Phase 6: pricing, reports, analytics export, staff, admin users. Real backend + Postgres, real browser.
// Usage: node e2e_phase6.cjs <baseUrl> <shotsDir> [apiLog]
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');

const [base, shots, apiLog = '/tmp/api.log'] = process.argv.slice(2);
const psql = (sql) => execSync(`psql -h /var/tmp -p 54329 -U postgres -d ${process.env.E2E_DB || 'mdev'} -Atc "${sql.replace(/"/g, '\\"')}"`).toString().trim();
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
async function signIn(page, email, password = PASSWORD) {
  await page.goto(`${base}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
}

(async () => {
  const browser = await chromium.launch();
  const stamp = Date.now() % 1e7;
  const errors = [];
  const watch = (page) => page.on('pageerror', (e) => errors.push(e.message));

  // ---------------------------------------------------------------- setup: owner, facility, court, player, admin
  const ownerEmail = `p6owner.${stamp}@matchify.pk`;
  const owner = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Kamran Shah', email: ownerEmail, phone: `0335${String(stamp).padStart(7, '0')}`, password: PASSWORD, role: 'ground_owner' }) });
  const ot = owner.body.token;
  const venue = `P6 Arena ${stamp}`;
  const f = await api('/grounds', { method: 'POST', body: JSON.stringify({ name: venue, description: '', address: 'Jinnah Ave', city: 'Blue Area, Islamabad', phone: '051 2000000', email: 'p6@arena.pk', sportIds: ['sport_futsal'], status: 'active' }) }, ot);
  const c = await api('/courts', { method: 'POST', body: JSON.stringify({ facilityId: f.body.id, name: 'Pitch 1', sportId: 'sport_futsal', courtType: 'Synthetic Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '4000', description: '', status: 'active' }) }, ot);
  psql(`update grounds set approval_status='approved' where ground_id=${f.body.id}`);
  const tomorrow = psql(`select (app_now() + interval '1 day')::date`);
  const playerEmail = `p6player.${stamp}@matchify.pk`;
  const player = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Zara Iqbal', email: playerEmail, phone: `0336${String(stamp).padStart(7, '0')}`, password: PASSWORD, role: 'player' }) });
  const pt = player.body.token;
  await api('/wallet/topup', { method: 'POST', body: JSON.stringify({ amount: 20000, idempotency_key: crypto.randomUUID() }) }, pt);
  const adminEmail = `p6admin.${stamp}@matchify.pk`;
  const adm = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Nida Admin', email: adminEmail, phone: `0337${String(stamp).padStart(7, '0')}`, password: PASSWORD, role: 'player' }) });
  psql(`insert into user_roles (user_id, role_id) select ${adm.body.user.id}, role_id from roles where role_name='Admin'`);

  // ---------------------------------------------------------------- owner: pricing rule from the UI
  const octx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
  const op = await octx.newPage();
  watch(op);
  await signIn(op, ownerEmail);
  await op.goto(`${base}/pricing`);
  await op.getByRole('button', { name: 'Add your first rule' }).click({ timeout: 15000 });
  const dlg = op.getByRole('dialog', { name: 'New pricing rule' });
  await dlg.getByLabel(/^Name/).fill('Evening peak');
  for (const d of ['Sat', 'Sun']) await dlg.getByRole('button', { name: d, exact: true }).click(); // weekdays are preset
  await dlg.getByLabel(/^From/).fill('18:00');
  await dlg.getByLabel(/Change \(%\)/).fill('25');
  check('rule form shows an example price', /PKR 4,000 → PKR 5,000/.test(await dlg.innerText()));
  await op.screenshot({ path: `${shots}/p6-1-rule-form.png` });
  await dlg.getByRole('button', { name: 'Add rule' }).click();
  await op.getByText('Evening peak').waitFor({ timeout: 10000 });
  check('rule saved', psql(`select adjust_value::int||'/'||cardinality(days) from pricing_rules where ground_id=${f.body.id}`) === '25/7');

  // A slot added from the Schedule shows and gets the peak price.
  await op.goto(`${base}/schedule`);
  await op.getByRole('button', { name: 'Add slot' }).click({ timeout: 15000 });
  const sdlg = op.getByRole('dialog', { name: 'Add slot' });
  await sdlg.getByLabel('Court').selectOption({ label: `Pitch 1` }).catch(async () => {
    const opts = await sdlg.getByLabel('Court').locator('option').allInnerTexts();
    const pick = opts.find((o) => o.includes('Pitch 1') && o.includes(venue)) ?? opts.find((o) => o.includes(venue));
    await sdlg.getByLabel('Court').selectOption({ label: pick });
  });
  await sdlg.getByLabel('Date').fill(tomorrow);
  await sdlg.getByLabel('Start time').fill('19:00');
  await sdlg.getByLabel('End time').fill('20:00');
  await sdlg.getByLabel('Price (PKR)').fill('4000');
  await sdlg.getByText(/Evening peak: this slot will cost/).waitFor({ timeout: 10000 });
  check('slot form previews the peak price', /PKR 5,000/.test(await sdlg.innerText()));
  await op.screenshot({ path: `${shots}/p6-2-slot-preview.png` });
  await sdlg.getByRole('button', { name: /Add slot|Create slot|Save/ }).last().click();
  await sdlg.waitFor({ state: 'hidden', timeout: 15000 });
  const peakSlot = psql(`select slot_id||'/'||price::int||'/'||base_price::int from slots where court_id=${c.body.id} and slot_date='${tomorrow}' and start_time='19:00'`);
  check('slot saved at the peak price', /\/5000\/4000$/.test(peakSlot), peakSlot);

  // An open slot made before the rule changed is re-priced by "Apply to open slots".
  const plain = await api('/slots', { method: 'POST', body: JSON.stringify({ court_id: c.body.id, date: tomorrow, start_time: '20:00', end_time: '21:00', price: 4000, apply_pricing: false }) }, ot);
  const early = await api('/slots', { method: 'POST', body: JSON.stringify({ court_id: c.body.id, date: tomorrow, start_time: '10:00', end_time: '11:00', price: 4000 }) }, ot);
  await op.goto(`${base}/pricing`);
  await op.getByRole('button', { name: 'Apply to open slots' }).click({ timeout: 15000 });
  await op.getByRole('dialog', { name: 'Apply your rules to open slots?' }).getByRole('button', { name: 'Apply rules' }).click();
  await op.getByText(/re-priced/).waitFor({ timeout: 10000 });
  check('apply re-prices the open evening slot only', psql(`select price::int from slots where slot_id=${plain.body.id}`) === '5000' && psql(`select price::int from slots where slot_id=${early.body.id}`) === '4000');

  // The player pays the peak price.
  const peakId = peakSlot.split('/')[0];
  const b1 = await api('/bookings', { method: 'POST', body: JSON.stringify({ slot_id: peakId, payment_method: 'wallet', idempotency_key: crypto.randomUUID() }) }, pt);
  check('booking charged the peak price', b1.status === 201 && psql(`select amount::int from bookings where booking_id=${b1.body.booking.id}`) === '5000');
  const b2 = await api('/bookings', { method: 'POST', body: JSON.stringify({ slot_id: early.body.id, payment_method: 'cash', idempotency_key: crypto.randomUUID() }) }, pt);
  const ref2 = `BK-${10000 + Number(b2.body.booking.id)}`;

  // ---------------------------------------------------------------- reports and analytics export
  await op.goto(`${base}/reports`);
  await op.getByRole('heading', { name: 'Booking report' }).waitFor({ timeout: 15000 });
  await op.getByLabel('Period', { exact: true }).selectOption('custom');
  await op.getByLabel('From', { exact: true }).fill(tomorrow);
  await op.getByLabel('To', { exact: true }).fill(tomorrow);
  await op.getByRole('cell', { name: ref2 }).waitFor({ timeout: 15000 });
  check('report preview lists the bookings', (await op.getByRole('cell', { name: /^BK-/ }).count()) === 2);
  await op.screenshot({ path: `${shots}/p6-3-reports.png`, fullPage: true });
  const [csv] = await Promise.all([op.waitForEvent('download'), op.getByRole('button', { name: 'Download CSV' }).click()]);
  const csvText = fs.readFileSync(await csv.path(), 'utf8');
  check('CSV download has the bookings', csv.suggestedFilename().endsWith('.csv') && csvText.includes(ref2) && csvText.includes('Zara Iqbal'), csv.suggestedFilename());
  const [pdf] = await Promise.all([op.waitForEvent('download'), op.getByRole('button', { name: 'Download PDF' }).click()]);
  check('PDF download is a PDF', fs.readFileSync(await pdf.path()).subarray(0, 5).toString() === '%PDF-', pdf.suggestedFilename());
  await op.getByRole('radio', { name: /Revenue/ }).check();
  await op.getByRole('heading', { name: 'Revenue report' }).waitFor({ timeout: 15000 });
  check('revenue report shows the wallet payment', /PKR 5,000/.test(await op.locator('main').innerText()));

  await op.goto(`${base}/analytics`);
  await op.getByRole('button', { name: 'Export PDF' }).waitFor({ timeout: 15000 });
  const [apdf] = await Promise.all([op.waitForEvent('download'), op.getByRole('button', { name: 'Export PDF' }).click()]);
  check('analytics exports a PDF', apdf.suggestedFilename().startsWith('matchify-analytics-') && fs.readFileSync(await apdf.path()).subarray(0, 5).toString() === '%PDF-');

  // ---------------------------------------------------------------- staff: invited from the UI, sets a password, works the desk
  const staffEmail = `p6desk.${stamp}@matchify.pk`;
  await op.goto(`${base}/staff`);
  await op.getByText('No staff yet').waitFor({ timeout: 15000 });
  await op.getByRole('button', { name: 'Add staff' }).first().click();
  const add = op.getByRole('dialog', { name: 'Add staff' });
  await add.getByLabel(/Full name/).fill('Faisal Desk');
  await add.getByLabel(/Work email/).fill(staffEmail);
  await add.getByLabel(/Mobile number/).fill(`0338${String(stamp).padStart(7, '0')}`);
  if ((await add.getByRole('button', { name: venue }).getAttribute('aria-pressed')) !== 'true') await add.getByRole('button', { name: venue }).click();
  await add.getByRole('button', { name: 'Add and send invitation' }).click();
  await op.getByText('Faisal Desk added').waitFor({ timeout: 10000 });
  check('staff listed as invited', /Invitation sent/.test(await op.locator('main').innerText()));
  await op.waitForTimeout(300);
  const log = fs.readFileSync(apiLog, 'utf8');
  const link = [...log.matchAll(/(http\S+reset-password\?token=\S+&invite=1)/g)].map((m) => m[1]).filter((l) => log.slice(Math.max(0, log.indexOf(l) - 400), log.indexOf(l)).includes(staffEmail)).at(-1);
  check('invitation emailed (logged) with a link', !!link);

  const sctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const sp = await sctx.newPage();
  watch(sp);
  await sp.goto(link.replace(/^https?:\/\/[^/]+/, base));
  await sp.getByRole('heading', { name: 'Welcome to Matchify' }).waitFor({ timeout: 10000 });
  await sp.getByLabel('New password', { exact: true }).fill('Desk#Pass2026');
  await sp.getByLabel('Confirm new password').fill('Desk#Pass2026');
  await sp.screenshot({ path: `${shots}/p6-4-staff-welcome.png` });
  await sp.getByRole('button', { name: 'Set password' }).click();
  await sp.waitForURL((u) => u.pathname === '/login', { timeout: 10000 });
  await signIn(sp, staffEmail, 'Desk#Pass2026');
  await sp.getByText(/today at the facilities you work at/).waitFor({ timeout: 15000 });
  const nav = await sp.getByRole('navigation').first().innerText();
  check('staff navigation: schedule and bookings, no money pages', /Schedule/.test(nav) && /Bookings/.test(nav) && !/Payments|Analytics|Wallet|Pricing/.test(nav));
  check('staff dashboard hides revenue', !(await sp.getByText("Today's Revenue").count()));
  await sp.screenshot({ path: `${shots}/p6-5-staff-dashboard.png`, fullPage: true });

  await sp.goto(`${base}/bookings`);
  await sp.getByRole('button', { name: `Open booking ${ref2}` }).first().click({ timeout: 15000 });
  await sp.getByRole('button', { name: 'Confirm booking' }).first().click();
  await sp.getByRole('dialog', { name: 'Confirm this booking?' }).getByRole('button', { name: 'Confirm booking' }).click();
  await sp.getByText('has been notified').waitFor({ timeout: 10000 });
  check('staff confirmed the cash booking', psql(`select booking_status from bookings where booking_id=${b2.body.booking.id}`) === 'Confirmed');
  await sp.goto(`${base}/schedule`);
  await sp.getByRole('heading', { name: 'Schedule' }).waitFor({ timeout: 10000 });
  check('staff schedule has no slot creation', (await sp.getByRole('button', { name: 'Add slot' }).count()) === 0);
  await sp.goto(`${base}/payments`);
  await sp.waitForTimeout(1200);
  check('staff are kept out of payments', !(await sp.getByRole('heading', { name: 'Payments' }).count()));

  // Owner removes them: access ends at once.
  await op.goto(`${base}/staff`);
  await op.getByRole('button', { name: 'Remove Faisal Desk' }).click({ timeout: 10000 });
  await op.getByRole('dialog', { name: 'Remove Faisal Desk?' }).getByRole('button', { name: 'Remove' }).click();
  await op.getByText('No staff yet').waitFor({ timeout: 10000 });
  await sp.goto(`${base}/bookings`);
  await sp.waitForURL((u) => u.pathname === '/login', { timeout: 15000 }).catch(() => {});
  check('removed staff are signed out', new URL(sp.url()).pathname === '/login', sp.url());

  // ---------------------------------------------------------------- admin: suspend and reinstate the player; platform analytics
  const actx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ap = await actx.newPage();
  watch(ap);
  await signIn(ap, adminEmail);
  await ap.goto(`${base}/admin/users`);
  await ap.getByLabel('Search users').fill(playerEmail); // earlier runs left other Zaras on the dev database
  const row = ap.getByRole('row').filter({ hasText: playerEmail });
  await row.waitFor({ timeout: 15000 });
  await row.getByRole('button', { name: 'Suspend Zara Iqbal' }).click({ timeout: 15000 });
  const sus = ap.getByRole('dialog', { name: 'Suspend Zara Iqbal?' });
  await sus.getByLabel(/Reason/).fill('Abusive messages to staff');
  await sus.getByRole('button', { name: 'Suspend account' }).click();
  await row.getByRole('button', { name: 'Reinstate Zara Iqbal' }).waitFor({ timeout: 10000 });
  await ap.screenshot({ path: `${shots}/p6-6-admin-suspended.png` });
  const blocked = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: playerEmail, password: PASSWORD }) });
  check('suspended player sees the reason at sign-in', blocked.status === 403 && /Abusive messages to staff/.test(blocked.body.message), blocked.body?.message);
  check('their old session is over', (await api('/wallet', {}, pt)).status === 401);
  await row.getByRole('button', { name: 'Reinstate Zara Iqbal' }).click();
  await ap.getByRole('dialog', { name: 'Reinstate Zara Iqbal?' }).getByRole('button', { name: 'Reinstate account' }).click();
  await row.getByRole('button', { name: 'Suspend Zara Iqbal' }).waitFor({ timeout: 10000 });
  check('reinstated player can sign in', (await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: playerEmail, password: PASSWORD }) })).status === 200);

  await ap.goto(`${base}/analytics`);
  await ap.getByRole('heading', { name: 'User activity' }).waitFor({ timeout: 15000 });
  check('admin analytics shows user activity', /New accounts/.test(await ap.locator('main').innerText()));
  await ap.screenshot({ path: `${shots}/p6-7-admin-analytics.png`, fullPage: true });
  await ap.goto(`${base}/reports`);
  await ap.getByRole('radio', { name: /User activity/ }).check({ timeout: 15000 });
  await ap.getByRole('heading', { name: 'User activity report' }).waitFor({ timeout: 15000 });
  check('admin user activity report lists the new accounts', (await ap.locator('main').innerText()).includes(playerEmail));

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('E2E crashed:', e.message.split('\n').slice(0, 8).join('\n'));
  process.exit(2);
});

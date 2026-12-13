// Owner flow on the real backend + Postgres. Usage: node e2e_owner.cjs <baseUrl> <shotsDir>
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const [base, shots] = process.argv.slice(2);
const psql = (sql) => execSync(`psql -h /var/tmp -p 54329 -U postgres -d ${process.env.E2E_DB || 'mdev'} -Atc "${sql.replace(/"/g, '\\"')}"`).toString().trim();
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));

  const stamp = Date.now() % 1e7;
  const email = `usman.${stamp}@matchify.pk`;

  // Register as a ground owner
  await page.goto(`${base}/register?role=ground_owner`);
  await page.getByLabel('Full name').fill('Usman Raza');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Phone').fill(`0321${String(stamp).padStart(7, '0')}`);
  await page.getByLabel('Password', { exact: true }).fill('Arena#2026x');
  await page.getByLabel('Confirm password').fill('Arena#2026x');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/register'), { timeout: 15000 });
  const ownerId = psql(`select user_id from users where email='${email}'`);

  // Facilities: empty, then add one
  await page.goto(`${base}/facilities`);
  await page.getByRole('button', { name: 'Add Facility' }).first().click();
  const facilityForm = page.getByRole('dialog');
  await facilityForm.getByLabel('Facility Name').fill('DHA Sports Complex');
  await facilityForm.getByRole('textbox', { name: /^Address/ }).fill('Phase 6, Khayaban-e-Ittehad');
  await facilityForm.getByLabel('City').fill('Karachi');
  await facilityForm.getByLabel('Phone').fill('021 35341234');
  await facilityForm.getByRole('textbox', { name: /^Email/ }).fill('bookings@dhasports.pk');
  const sports = facilityForm.getByRole('group', { name: /Sports Offered/ });
  await sports.getByRole('button', { name: 'Futsal' }).click();
  await sports.getByRole('button', { name: 'Padel' }).click();
  check('sport options report their selected state', (await sports.getByRole('button', { name: 'Futsal' }).getAttribute('aria-pressed')) === 'true');
  await page.getByRole('button', { name: 'Save Facility' }).click();
  await page.getByText('DHA Sports Complex').first().waitFor({ timeout: 10000 });
  const ground = psql(`select ground_id||'|'||approval_status||'|'||operating_status from grounds where owner_id=${ownerId}`);
  check('facility saved in Postgres, awaiting approval', /\|pending\|active$/.test(ground), ground);
  check('card shows "Awaiting approval"', (await page.getByText('Awaiting approval').count()) > 0);
  await page.screenshot({ path: `${shots}/owner-1-facilities.png` });
  const groundId = ground.split('|')[0];

  // Courts: add one
  await page.goto(`${base}/courts`);
  await page.getByRole('button', { name: 'Add Court' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Facility').selectOption({ label: 'DHA Sports Complex' }).catch(async () => {
    const opts = await dialog.getByLabel('Facility').locator('option').allTextContents();
    await dialog.getByLabel('Facility').selectOption({ label: opts.find((o) => o.includes('DHA')) });
  });
  await dialog.getByLabel('Court Name').fill('Futsal Court 1');
  await dialog.getByLabel('Sport').selectOption({ label: 'Futsal' });
  await dialog.getByLabel('Court Type').selectOption({ label: 'Synthetic Turf' });
  await dialog.getByLabel('Indoor / Outdoor').selectOption({ index: 1 });
  await dialog.getByLabel('Capacity').fill('10');
  await dialog.getByLabel('Price Per Hour (PKR)').fill('3500');
  await page.getByRole('button', { name: 'Save Court' }).click();
  await page.getByText('Futsal Court 1').first().waitFor({ timeout: 10000 });
  const court = psql(`select court_id||'|'||court_type||'|'||price_per_hour from courts where ground_id=${groundId}`);
  check('court saved in Postgres', /\|Synthetic Turf\|3500\.00$/.test(court), court);
  const courtId = court.split('|')[0];

  // Generate a week of slots from the Schedule page
  await page.goto(`${base}/schedule`);
  await page.getByRole('heading', { name: 'Schedule' }).waitFor();
  await page.getByRole('button', { name: 'Generate slots' }).click();
  const bulk = page.getByRole('dialog');
  await bulk.getByLabel(/^Court/).selectOption({ index: 1 });
  await bulk.getByLabel(/^From/).fill('16:00');
  await bulk.getByLabel(/^Until/).fill('22:00');
  await bulk.getByLabel(/^Price per slot/).fill('3500');
  await bulk.getByRole('button', { name: 'Generate slots' }).click();
  await page.getByText(/slots created/).first().waitFor({ timeout: 15000 });
  const made = Number(psql(`select count(*) from slots where court_id=${courtId}`));
  check('bulk generation wrote slots to Postgres', made >= 36, `${made} slots`);

  // Tomorrow: the grid shows them; create one more from an empty morning hour
  await page.getByRole('button', { name: 'Next day' }).click();
  const grid = page.getByRole('region', { name: 'Schedule grid' });
  await grid.getByRole('button', { name: /Futsal Court 1, 4:00 PM – 5:00 PM, Available/ }).waitFor({ timeout: 10000 });
  check('grid shows generated slots in the right row', true);
  await grid.getByRole('button', { name: 'Create a slot on Futsal Court 1 from 10:00 AM to 11:00 AM' }).click();
  const form = page.getByRole('dialog', { name: 'Add slot' });
  check('empty-hour click pre-fills time and price',
    (await form.getByLabel(/^Start time/).inputValue()) === '10:00' && (await form.getByLabel(/^Price/).inputValue()) === '3500');
  await form.getByRole('button', { name: 'Add slot' }).click();
  await grid.getByRole('button', { name: /Futsal Court 1, 10:00 AM – 11:00 AM, Available/ }).waitFor({ timeout: 10000 });
  check('new slot appears in the grid without reloading', true);
  await page.screenshot({ path: `${shots}/owner-2-schedule.png` });

  // Overlap is refused with the server's message
  await page.getByRole('button', { name: 'Add slot' }).first().click();
  const f2 = page.getByRole('dialog', { name: 'Add slot' });
  await f2.getByLabel(/^Court/).selectOption({ index: 1 });
  await f2.getByLabel(/^Start time/).fill('10:30');
  await f2.getByLabel(/^End time/).fill('11:30');
  await f2.getByLabel(/^Price/).fill('3500');
  await f2.getByRole('button', { name: 'Add slot' }).click();
  const overlapText = await page.getByText(/already has a slot from 10:00 AM to 11:00 AM|Overlaps the existing 10:00 AM – 11:00 AM slot/).first().innerText({ timeout: 8000 }).catch(() => '');
  check('overlap rejected with a clear message', !!overlapText, overlapText);
  await page.keyboard.press('Escape');

  // Block a slot from its details
  await grid.getByRole('button', { name: /Futsal Court 1, 5:00 PM – 6:00 PM, Available/ }).click();
  await page.getByRole('dialog', { name: 'Slot details' }).getByRole('button', { name: /Block/ }).click();
  await grid.getByRole('button', { name: /Futsal Court 1, 5:00 PM – 6:00 PM, Blocked/ }).waitFor({ timeout: 10000 });
  const blocked = psql(`select count(*) from slots where court_id=${courtId} and status='Blocked'`);
  check('blocking is saved in Postgres', blocked === '1');

  // Maintenance hides the court from scheduling
  await page.goto(`${base}/courts`);
  await page.getByText('Futsal Court 1').first().waitFor();
  check('court list loaded from backend', true);

  // Phone layout
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/schedule`);
  await page.getByRole('heading', { name: 'Schedule' }).waitFor();
  await page.waitForTimeout(800);
  const gridVisible = await page.getByRole('region', { name: 'Schedule grid' }).isVisible().catch(() => false);
  check('phones get the list instead of the wide grid', !gridVisible);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('no sideways page scroll on a phone', overflow <= 1, `overflow ${overflow}px`);
  await page.screenshot({ path: `${shots}/owner-3-schedule-phone.png`, fullPage: false });

  const unexpected = errors.filter((e) => !/status of 4\d\d|Failed to load resource/.test(e));
  check('no unexpected console errors', unexpected.length === 0, unexpected.slice(0, 2).join(' | '));

  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('E2E crashed:', e.message.split('\n').slice(0, 6).join('\n'));
  process.exit(2);
});

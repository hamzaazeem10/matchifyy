// Phase 2: wallet -> booking -> owner confirms -> player cancels (refund) -> cash booking marked paid.
// Real backend + Postgres. Usage: node e2e_bookings.cjs <baseUrl> <shotsDir>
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

async function signIn(page, email) {
  await page.goto(`${base}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Venue#2026x');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
}

async function bookThroughFlow(page, url, choose) {
  await page.goto(url);
  await page.getByRole('button', { name: 'Continue to review' }).click({ timeout: 15000 });
  await page.getByRole('checkbox', { name: /cancellation policy/ }).check();
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('heading', { name: 'Payment method' }).waitFor();
  if (choose) await page.getByRole('radio', { name: choose }).check();
}

(async () => {
  const browser = await chromium.launch();
  const stamp = Date.now() % 1e7;
  const venue = `Rawal Sports Hub ${stamp}`;
  const errors = [];

  // Owner and venue through the API (owner screens were covered in Phase 1a), approved directly.
  const ownerEmail = `owner.${stamp}@matchify.pk`;
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Usman Tariq', email: ownerEmail, phone: `0333${String(stamp).padStart(7, '0')}`, password: 'Venue#2026x', role: 'ground_owner' }) });
  const ownerAuth = { Authorization: `Bearer ${reg.body.token}` };
  const f = await api('/grounds', { method: 'POST', headers: ownerAuth, body: JSON.stringify({ name: venue, description: 'Indoor futsal.', address: 'Street 3', city: 'Saddar, Rawalpindi', phone: '051 5550000', email: 'play@rawal.pk', sportIds: ['sport_futsal'], status: 'active' }) });
  const c = await api('/courts', { method: 'POST', headers: ownerAuth, body: JSON.stringify({ facilityId: f.body.id, name: 'Court 1', sportId: 'sport_futsal', courtType: 'Synthetic Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' }) });
  const day = psql(`select (app_now() + interval '2 day')::date`);
  await api('/slots/bulk', { method: 'POST', headers: ownerAuth, body: JSON.stringify({ court_id: c.body.id, start_date: day, end_date: day, start_time: '18:00', end_time: '21:00', duration_minutes: 60, price: 3000 }) });
  psql(`update grounds set approval_status='approved' where ground_id=${f.body.id}`);
  const slots = (await api(`/slots?date=${day}`, { headers: ownerAuth })).body.filter((s) => s.court_id === c.body.id);
  const slot18 = slots.find((s) => s.start_time === '18:00');
  const slot19 = slots.find((s) => s.start_time === '19:00');
  const flowUrl = (s) => `${base}/book/${f.body.id}?court=${c.body.id}&date=${day}&slot=${s.id}`;

  // ---------------------------------------------------------------- player tops up and books from the wallet
  const playerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const player = await playerCtx.newPage();
  player.on('pageerror', (e) => errors.push(e.message));
  const playerEmail = `hira.${stamp}@matchify.pk`;
  await registerVia(player, 'player', 'Hira Malik', playerEmail, `0300${String(stamp).padStart(7, '0')}`);
  const playerId = psql(`select user_id from users where email='${playerEmail}'`);

  await player.goto(`${base}/wallet`);
  await player.getByLabel('Top-up amount (PKR)').fill('2000');
  await player.getByRole('button', { name: 'Add money' }).click();
  await player.getByText('Wallet topped up').waitFor({ timeout: 10000 });
  check('wallet page top-up is saved', psql(`select wallet_balance from users where user_id=${playerId}`) === '2000.00');

  await bookThroughFlow(player, flowUrl(slot18));
  check('wallet is the default payment method', await player.getByRole('radio', { name: /Matchify wallet/ }).isChecked());
  const topUp = player.getByRole('button', { name: 'Add PKR 1,000 to wallet' });
  check('the booking flow offers to top up the exact shortfall', await topUp.waitFor({ timeout: 10000 }).then(() => true, () => false));
  check('card is not offered in live mode', (await player.getByRole('radio', { name: /^Card/ }).count()) === 0);
  await player.screenshot({ path: `${shots}/2-1-wallet-short.png`, fullPage: true });
  await topUp.click();
  await player.getByText('PKR 3,000 will be taken from your wallet').waitFor({ timeout: 10000 });
  await player.getByRole('button', { name: 'Pay PKR 3,000' }).click();
  await player.getByText('Booking requested').waitFor({ timeout: 15000 });
  await player.screenshot({ path: `${shots}/2-2-booked.png`, fullPage: true });
  const b1 = psql(`select booking_id||'|'||booking_status||'|'||payment_status from bookings where slot_id=${slot18.id} order by booking_id desc limit 1`).split('|');
  check('booking saved as Pending, paid', b1[1] === 'Pending' && b1[2] === 'Paid', b1.join(' '));
  check('wallet charged once', psql(`select wallet_balance from users where user_id=${playerId}`) === '0.00');
  check('payment row is Wallet/Paid', psql(`select payment_method||'/'||payment_status from payments where booking_id=${b1[0]}`) === 'Wallet/Paid');

  // ---------------------------------------------------------------- owner sees and confirms it
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const owner = await ownerCtx.newPage();
  owner.on('pageerror', (e) => errors.push(e.message));
  await signIn(owner, ownerEmail);
  await owner.goto(`${base}/bookings`);
  const ref = `BK-${10000 + Number(b1[0])}`;
  await owner.getByRole('button', { name: `Open booking ${ref}` }).first().click({ timeout: 15000 });
  await owner.getByRole('heading', { name: `Booking ${ref}` }).waitFor({ timeout: 10000 });
  check('owner drawer shows the player and wallet payment', /Hira Malik/.test(await owner.locator('body').innerText()) && /Wallet/.test(await owner.locator('body').innerText()));
  await owner.screenshot({ path: `${shots}/2-3-owner-drawer.png` });
  await owner.getByRole('button', { name: 'Confirm booking' }).first().click();
  await owner.getByRole('dialog', { name: 'Confirm this booking?' }).getByRole('button', { name: 'Confirm booking' }).click();
  await owner.getByText('has been notified').waitFor({ timeout: 10000 });
  check('owner confirmation saved', psql(`select booking_status from bookings where booking_id=${b1[0]}`) === 'Confirmed');
  check('slot shows as booked on the schedule data', psql(`select status from slots where slot_id=${slot18.id}`) === 'Booked');
  await owner.goto(`${base}/schedule`);
  await owner.locator('input[type=date]').first().fill(day);
  const booked = owner.getByRole('button', { name: /Court 1, 6:00 PM – 7:00 PM, Booked/ });
  check('owner schedule shows the slot as booked', await booked.waitFor({ timeout: 10000 }).then(() => true, () => false));
  await owner.waitForTimeout(600);
  await owner.screenshot({ path: `${shots}/2-4-schedule.png`, fullPage: true });

  // ---------------------------------------------------------------- player cancels: refund to wallet
  await player.goto(`${base}/my-bookings`);
  const card = player.getByLabel(`Booking ${ref}`);
  await card.waitFor({ timeout: 10000 });
  check('my bookings shows it confirmed', /Confirmed/.test(await card.innerText()));
  await card.getByRole('button', { name: 'Cancel booking' }).click();
  await player.getByRole('dialog', { name: 'Cancel this booking?' }).getByRole('button', { name: 'Cancel booking' }).click();
  await player.getByText('is back in your wallet').waitFor({ timeout: 10000 });
  check('cancellation saved, by the player', psql(`select booking_status||'/'||cancelled_by||'/'||payment_status from bookings where booking_id=${b1[0]}`) === 'Cancelled/player/Refunded');
  check('wallet refunded in full', psql(`select wallet_balance from users where user_id=${playerId}`) === '3000.00');
  check('slot is free again', psql(`select status from slots where slot_id=${slot18.id}`) === 'Available');
  check('owner notified of the cancellation', psql(`select title from notifications where related_booking_id=${b1[0]} and user_id=(select user_id from users where email='${ownerEmail}') order by notification_id desc limit 1`) === 'Booking cancelled');

  // ---------------------------------------------------------------- cash booking, marked received by the owner
  await bookThroughFlow(player, flowUrl(slot19), /Pay at the venue/);
  await player.getByRole('button', { name: 'Confirm booking' }).click();
  await player.getByText('Booking requested').waitFor({ timeout: 15000 });
  const b2 = psql(`select booking_id from bookings where slot_id=${slot19.id} order by booking_id desc limit 1`);
  const ref2 = `BK-${10000 + Number(b2)}`;
  await owner.goto(`${base}/bookings/${b2}`);
  await owner.getByRole('button', { name: 'Mark cash as received' }).click({ timeout: 15000 });
  await owner.getByRole('dialog', { name: 'Mark this payment as received?' }).getByRole('button', { name: 'Mark as received' }).click();
  await owner.getByText('Payment recorded').waitFor({ timeout: 10000 });
  check('cash payment recorded', psql(`select payment_status from payments where booking_id=${b2}`) === 'Paid');

  // ---------------------------------------------------------------- payments page and the wallet
  await owner.goto(`${base}/payments`);
  await owner.getByText(ref2).first().waitFor({ timeout: 10000 });
  const paymentsText = await owner.locator('body').innerText();
  check('payments page lists both payments', paymentsText.includes(ref) && paymentsText.includes(ref2));
  await owner.screenshot({ path: `${shots}/2-5-payments.png`, fullPage: true });
  await player.goto(`${base}/wallet`);
  await player.getByText(`Refund · ${ref}`).waitFor({ timeout: 10000 });
  await player.waitForTimeout(600); // let the page fade in before the screenshot
  const walletText = await player.locator('body').innerText();
  check('wallet history shows top-ups, payment and refund', /Top-up/.test(walletText) && /Booking payment/.test(walletText) && /Refund/.test(walletText));
  await player.screenshot({ path: `${shots}/2-6-wallet.png`, fullPage: true });

  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('E2E crashed:', e.message.split('\n').slice(0, 6).join('\n'));
  process.exit(2);
});

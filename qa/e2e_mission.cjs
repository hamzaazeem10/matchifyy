// End-to-end journeys for the booking tracker, check-in codes, manual payments, notifications and the venue page's
// "Getting there" (map, start point, bike/car road distance and time, directions), with role and adversarial checks.
// Real browser, real backend and a local Postgres replica. Routing uses fake_routing.cjs (MOCK OSRM and Valhalla servers:
// start the API with OSRM_URL=http://localhost:5599 VALHALLA_URL=http://localhost:5599/valhalla); it proves how routes
// are shown, not real road data.
// Usage: node e2e_mission.cjs <baseUrl> <shotsDir> [apiLog]
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');
const crypto = require('crypto');

const [base, shots] = process.argv.slice(2);
const apiLog = process.argv[4] || '/tmp/api.log';
const psql = (sql) => execSync(`psql -h /var/tmp -p 54329 -U postgres -d ${process.env.E2E_DB || 'mdev'} -Atc "${sql.replace(/"/g, '\\"')}"`).toString().trim();
const PASSWORD = 'Venue#2026x';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const api = async (path, opts = {}) => {
  const res = await fetch(`${base}/api${path}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const bearer = (t) => ({ Authorization: `Bearer ${t}` });

async function login(page, email) {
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
  const watch = (page, who) => {
    page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|tile\.openstreetmap/.test(m.text()) && errors.push(`${who} console: ${m.text()}`));
  };
  let step = 'setup';
  const pages = [];
  try {
    // ------------------------------------------------------------ owner registers and lists a venue with a map pin (UI)
    const ownerEmail = `owner.${stamp}@matchify.pk`;
    const venue = `Margalla Futsal ${stamp}`;
    const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Usman Tariq', email: ownerEmail, phone: `0333${String(stamp).padStart(7, '0')}`, password: PASSWORD, role: 'ground_owner' }) });
    const ownerToken = reg.body.token;
    const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const owner = await ownerCtx.newPage();
    pages.push(owner);
    watch(owner, 'owner');
    step = 'owner creates venue';
    await login(owner, ownerEmail);
    await owner.goto(`${base}/facilities`);
    await owner.getByRole('button', { name: 'Add Facility' }).first().click();
    const form = owner.getByRole('dialog');
    const field = (name) => form.getByRole('textbox', { name: new RegExp(`^${name}`) });
    await field('Facility Name').fill(venue);
    await field('Address').fill('Plot 12, Jinnah Avenue');
    await field('City').fill('F-7, Islamabad');
    await field('Phone').fill('051 2345678');
    await field('Email').fill('desk@margalla.pk');
    // Half a pin is refused by the form.
    await field('Latitude').fill('33.7215');
    await form.getByRole('button', { name: 'Pick on map' }).click();
    const picker = owner.locator('.leaflet-container').last();
    await picker.waitFor({ timeout: 10000 });
    const box = await picker.boundingBox();
    await owner.mouse.click(box.x + box.width / 2 + 30, box.y + box.height / 2 - 20);
    const lat = await field('Latitude').inputValue();
    const lng = await field('Longitude').inputValue();
    check('owner: clicking the map fills latitude and longitude', /^\d+\.\d+$/.test(lat) && /^\d+\.\d+$/.test(lng), `${lat}, ${lng}`);
    await field('Latitude').fill('33.72150');
    await field('Longitude').fill('73.05600');
    await form.getByText('Futsal', { exact: true }).first().click();
    await owner.screenshot({ path: `${shots}/m-owner-form.png` });
    await form.getByRole('button', { name: 'Save Facility' }).click();
    await owner.getByText(venue).first().waitFor({ timeout: 10000 });
    const groundId = psql(`select ground_id from grounds where ground_name='${venue}'`);
    check('owner: venue saved with its pin', psql(`select latitude||','||longitude from grounds where ground_id=${groundId}`) === '33.721500,73.056000');

    // Admin approval, a court and slots (screens covered by other suites).
    psql(`update grounds set approval_status='approved' where ground_id=${groundId}`);
    const c = await api('/courts', { method: 'POST', headers: bearer(ownerToken), body: JSON.stringify({ facilityId: groundId, name: 'Court 1', sportId: 'sport_futsal', courtType: 'Synthetic Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' }) });
    const day = psql(`select (app_now() + interval '2 day')::date`);
    await api('/owners/me/booking-settings', { method: 'PUT', headers: bearer(ownerToken), body: JSON.stringify({ autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 0, advanceBookingDays: 30, defaultSlotMinutes: 60 }) });
    await api('/slots/bulk', { method: 'POST', headers: bearer(ownerToken), body: JSON.stringify({ court_id: c.body.id, start_date: day, end_date: day, start_time: '16:00', end_time: '20:00', duration_minutes: 60, price: 3000 }) });
    const slots = (await api(`/slots?date=${day}`, { headers: bearer(ownerToken) })).body.filter((s) => s.court_id === c.body.id);

    // ------------------------------------------------------------ player: venue page, location, bike/car, directions
    step = 'player venue page';
    const playerEmail = `hira.${stamp}@matchify.pk`;
    const preg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Hira Malik', email: playerEmail, phone: `0300${String(stamp).padStart(7, '0')}`, password: PASSWORD, role: 'player' }) });
    const playerToken = preg.body.token;
    const playerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, geolocation: { latitude: 33.6844, longitude: 73.0479 }, permissions: ['geolocation'] });
    const player = await playerCtx.newPage();
    pages.push(player);
    watch(player, 'player');
    const routeCalls = [];
    player.on('request', (r) => r.url().includes('/api/geo/route') && routeCalls.push(r.url()));
    await login(player, playerEmail);
    await player.goto(`${base}/discover/${groundId}`);
    await player.getByRole('heading', { name: 'Getting there' }).waitFor({ timeout: 15000 });
    check('player: full address shown before booking', await player.getByText('Plot 12, Jinnah Avenue, F-7, Islamabad').first().isVisible());
    check('player: map shows the venue pin', (await player.locator('.leaflet-marker-icon[title="' + venue + '"]').count()) === 1);
    check('player: no location requested or route fetched before asking', routeCalls.length === 0);
    await player.getByRole('button', { name: 'Use my location' }).click();
    await player.getByText('Road distance').waitFor({ timeout: 10000 });
    check('player: bike shows the motorcycle route, not labelled approximate', await player.getByText('By motorbike', { exact: true }).isVisible() && (await player.getByText(/approx/i).count()) === 0);
    check('player: route drawn on the map with the start point', (await player.locator('path.matchify-route').count()) === 1 && (await player.locator('path.matchify-origin').count()) === 1);
    const figures = async () => (await player.locator('dl').filter({ hasText: 'Road distance' }).locator('dd').allTextContents()).join(' / ');
    const bikeFig = await figures();
    check('player: motorcycle attribution shown', await player.getByText(/Motorcycle route © Valhalla/).isVisible());
    await player.getByRole('radio', { name: 'Car' }).click();
    await player.getByText('By car', { exact: true }).waitFor({ timeout: 10000 });
    const carFig = await figures();
    check('player: car has its own distance and time from OSRM (differs from the motorcycle route)', bikeFig !== carFig && /km/.test(carFig), `bike ${bikeFig}; car ${carFig}`);
    check('player: car attribution is OSRM', await player.getByText(/Route © OSRM/).isVisible());
    const sent = routeCalls.map((u) => new URL(u).searchParams);
    check('player: start point sent rounded to 4 decimals', sent.every((p) => /^\d+\.\d{1,4}$/.test(p.get('fromLat')) && /^\d+\.\d{1,4}$/.test(p.get('fromLng'))), sent.map((p) => `${p.get('fromLat')},${p.get('fromLng')}`).join(' '));
    await player.getByRole('radio', { name: 'Bike' }).click();
    await player.getByText('By motorbike', { exact: true }).waitFor();
    check('player: switching back to Bike is served from the cache', routeCalls.length === 2, `${routeCalls.length} requests`);
    const dir = await player.getByRole('link', { name: /Get directions/ }).getAttribute('href');
    check('player: Get directions opens OpenStreetMap directions to the venue', dir === 'https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=33.6844,73.0479;33.7215,73.056', dir);
    const gdir = await player.getByRole('link', { name: 'Navigate in the Google Maps app' }).getAttribute('href');
    check('player: Google Maps is only a plain navigation link (no key), without the device position', gdir.startsWith('https://www.google.com/maps/dir/?api=1&destination=33.7215,73.056') && !gdir.includes('origin=') && !/key=/.test(gdir), gdir);
    check('player: no Google API is called by the page', !(await player.evaluate(() => performance.getEntriesByType('resource').some((e) => /googleapis|maps\.google|gstatic\.com\/maps/.test(e.name)))));
    check('player: stored location is coarse (about 100 m)', JSON.parse(await player.evaluate(() => localStorage.getItem('matchify_location'))).lat === 33.684);
    await player.screenshot({ path: `${shots}/m-getting-there-desktop.png`, fullPage: true });

    // Manual start (pick on the map).
    await player.getByRole('button', { name: 'Pick on map' }).click();
    const rmap = player.locator('.leaflet-container').first();
    await rmap.scrollIntoViewIfNeeded();
    const rb = await rmap.boundingBox();
    await player.mouse.click(rb.x + rb.width * 0.75, rb.y + rb.height * 0.4);
    await player.getByText('Starting from: Point chosen on the map.').waitFor({ timeout: 5000 });
    check('player: a point picked on the map becomes the start and is used in directions', !(await player.getByRole('link', { name: /Get directions/ }).getAttribute('href')).includes('33.6844,73.0479') && (await player.getByRole('link', { name: 'Navigate in the Google Maps app' }).getAttribute('href')).includes('origin='));

    // Phone size.
    await player.setViewportSize({ width: 390, height: 844 });
    await player.getByRole('heading', { name: 'Getting there' }).scrollIntoViewIfNeeded();
    const overflow = await player.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('player: venue page has no sideways scroll on a phone', overflow <= 1, `${overflow}px`);
    await player.screenshot({ path: `${shots}/m-getting-there-phone.png`, fullPage: true });
    await player.setViewportSize({ width: 1280, height: 900 });

    // Permission denied, in a fresh context.
    step = 'location denied';
    const deniedCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const denied = await deniedCtx.newPage();
    pages.push(denied);
    watch(denied, 'guest');
    await denied.goto(`${base}/discover/${groundId}`);
    await denied.getByRole('heading', { name: 'Getting there' }).waitFor({ timeout: 15000 });
    await denied.getByRole('button', { name: 'Use my location' }).click();
    const alert = await denied.getByRole('alert').first().textContent({ timeout: 10000 });
    check('guest: denied location explains the way forward', /permission was denied|choose your area/i.test(alert), alert);
    await denied.getByRole('combobox', { name: 'Or choose your starting area' }).selectOption('G-11, Islamabad');
    await denied.getByText('Road distance').waitFor({ timeout: 10000 });
    check('guest: a chosen area gives a route without signing in', true);
    await deniedCtx.close();

    // Routing servers down: the page keeps the map and directions, and never shows the car figure as a bike one.
    step = 'provider down';
    execSync("pkill -f '[f]ake_routing.cjs' || true");
    await new Promise((r) => setTimeout(r, 300));
    const downCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const down = await downCtx.newPage();
    pages.push(down);
    await down.goto(`${base}/discover/${groundId}`);
    await down.getByRole('combobox', { name: 'Or choose your starting area' }).selectOption('Bahria Town, Rawalpindi');
    const downMsg = await down.getByRole('alert').first().textContent({ timeout: 15000 });
    check('routing down: no bike estimate, straight line labelled as not road distance', /no bike estimate is shown/.test(downMsg) && /not the road distance/.test(downMsg), downMsg);
    check('routing down: map and directions still there', (await down.locator('.leaflet-marker-icon').count()) >= 1 && (await down.getByRole('link', { name: /Get directions/ }).count()) === 1);
    await downCtx.close();
    execSync(`bash -c "cd ${__dirname} && (nohup node fake_routing.cjs 5599 > /tmp/routing.log 2>&1 &)"`);
    await new Promise((r) => setTimeout(r, 500));

    // ------------------------------------------------------------ player books (cash), owner confirms
    step = 'booking';
    const slot = slots.find((s) => s.start_time === '16:00');
    await player.goto(`${base}/book/${groundId}?court=${c.body.id}&date=${day}&slot=${slot.id}`);
    await player.getByRole('button', { name: 'Continue to review' }).click({ timeout: 15000 });
    await player.getByRole('checkbox', { name: /cancellation policy/ }).check();
    await player.getByRole('button', { name: 'Continue to payment' }).click();
    await player.getByRole('radio', { name: /Pay at the venue/ }).check();
    await player.getByRole('button', { name: 'Confirm booking' }).click();
    await player.getByText('Booking requested').waitFor({ timeout: 15000 });
    const bid = psql(`select booking_id from bookings where slot_id=${slot.id} order by booking_id desc limit 1`);
    const ref = `BK-${10000 + Number(bid)}`;
    check('booking placed: pending, payment unpaid', psql(`select booking_status||'/'||payment_status from bookings where booking_id=${bid}`) === 'Pending/Unpaid');
    await player.goto(`${base}/my-bookings`);
    const card = player.getByLabel(`Booking ${ref}`);
    await card.waitFor({ timeout: 10000 });
    check('tracker: player sees "placed" and no code yet', (await card.getByLabel(/^Check-in code /).count()) === 0);

    await owner.goto(`${base}/bookings/${bid}`);
    await owner.getByRole('button', { name: 'Confirm booking' }).first().click({ timeout: 15000 });
    await owner.getByRole('dialog', { name: 'Confirm this booking?' }).getByRole('button', { name: 'Confirm booking' }).click();
    await owner.getByText('has been notified').waitFor({ timeout: 10000 });
    check('confirmed: booking confirmed, payment still unpaid (separate)', psql(`select booking_status||'/'||payment_status from bookings where booking_id=${bid}`) === 'Confirmed/Unpaid');
    // The owner never sees the code: not on the page, not in the API.
    const token = psql(`select token from booking_check_ins where booking_id=${bid}`);
    const shown = `${token.slice(0, 4)}-${token.slice(4)}`;
    check('owner: code not on the booking page', !(await owner.content()).includes(token) && !(await owner.content()).includes(shown));
    const ownerView = await api(`/bookings/${bid}`, { headers: bearer(ownerToken) });
    check('owner: code not in the API response', !JSON.stringify(ownerView.body).includes(token) && ownerView.body.checkIn.code === undefined);

    // Move the session to start in 30 minutes, inside the check-in window.
    psql(`update slots set slot_date=(app_now()+interval '30 minutes')::date, start_time=date_trunc('minute', app_now()+interval '30 minutes')::time, end_time=date_trunc('minute', app_now()+interval '90 minutes')::time where slot_id=${slot.id}`);

    step = 'player code';
    await player.goto(`${base}/my-bookings`);
    const codeEl = player.getByLabel(/^Check-in code [0-9A-Z] /).first();
    await codeEl.waitFor({ timeout: 10000 });
    const uiCode = (await codeEl.getAttribute('aria-label')).replace('Check-in code ', '').replace(/ /g, '');
    check('player: sees their 8-character code', uiCode.replace('-', '') === token, uiCode);
    await player.screenshot({ path: `${shots}/m-player-code.png`, fullPage: true });

    // ------------------------------------------------------------ owner verifies: wrong code, then right code
    step = 'check-in';
    await owner.goto(`${base}/bookings/${bid}`);
    const codeBox = owner.getByLabel('Player’s check-in code');
    await codeBox.waitFor({ timeout: 10000 });
    await codeBox.fill(token === 'AAAAAAAA' ? 'BBBB-BBBB' : 'AAAA-AAAA');
    await owner.getByRole('button', { name: 'Verify & check in' }).click();
    await owner.getByText(/doesn’t match/).waitFor({ timeout: 10000 });
    check('owner: wrong code refused with tries left', await owner.getByText(/4 tries left/).first().isVisible());
    await codeBox.fill(uiCode.toLowerCase());
    await owner.getByRole('button', { name: 'Verify & check in' }).click();
    await owner.getByText(/Checked in/).first().waitFor({ timeout: 10000 });
    check('check-in saved: verified by the owner, attendance present', psql(`select (k.verified_by = u.user_id)::text || '/' || a.status from booking_check_ins k join users u on u.email='${ownerEmail}' join booking_attendance a on a.booking_id=k.booking_id where k.booking_id=${bid}`) === 'true/Present');
    check('check-in did not change the payment', psql(`select payment_status from bookings where booking_id=${bid}`) === 'Unpaid');
    const reuse = await api(`/bookings/${bid}/check-in`, { method: 'POST', headers: bearer(ownerToken), body: JSON.stringify({ token }) });
    check('reused code refused (409 already_checked_in)', reuse.status === 409 && reuse.body.errors.reason === 'already_checked_in');
    const cancelAfter = await api(`/bookings/${bid}/cancel`, { method: 'PATCH', headers: bearer(playerToken), body: JSON.stringify({}) });
    check('player cannot cancel after check-in', cancelAfter.status === 409);

    // ------------------------------------------------------------ owner records the cash; player sees it
    step = 'payment';
    await owner.goto(`${base}/bookings/${bid}`);
    await owner.getByRole('button', { name: 'Mark cash as received' }).click({ timeout: 15000 });
    await owner.getByRole('dialog', { name: 'Mark this payment as received?' }).getByRole('button', { name: 'Mark as received' }).click();
    await owner.getByText('Payment recorded').waitFor({ timeout: 10000 });
    check('payment: paid, booking still confirmed', psql(`select booking_status||'/'||payment_status from bookings where booking_id=${bid}`) === 'Confirmed/Paid');
    check('payment history: received, by the owner, with amount', psql(`select event||'/'||actor_role||'/'||amount from payment_events where booking_id=${bid}`) === 'received/owner/3000.00');
    const twice = await api(`/bookings/${bid}/mark-paid`, { method: 'POST', headers: bearer(ownerToken), body: '{}' });
    check('payment: second update refused', twice.status === 409);
    await player.goto(`${base}/my-bookings`);
    const pcard = player.getByLabel(`Booking ${ref}`);
    await pcard.waitFor({ timeout: 10000 });
    const ptext = await pcard.textContent();
    check('player: sees checked in and paid', /Checked in/i.test(ptext) && /Paid/i.test(ptext), ptext.slice(0, 160));

    // ------------------------------------------------------------ staff
    step = 'staff';
    const staffEmail = `desk.${stamp}@matchify.pk`;
    const add = await api('/staff', { method: 'POST', headers: bearer(ownerToken), body: JSON.stringify({ fullName: 'Front Desk', email: staffEmail, phone: `0345${String(stamp).padStart(7, '0')}`, facilityIds: [groundId] }) });
    check('owner adds staff', add.status === 201, String(add.status));
    await new Promise((r) => setTimeout(r, 400));
    const link = [...fs.readFileSync(apiLog, 'utf8').matchAll(new RegExp(`To <${staffEmail.replace(/\./g, '\\.')}>[\\s\\S]*?(http\\S+invite=1)`, 'g'))].at(-1)?.[1];
    await api('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: decodeURIComponent(new URL(link).searchParams.get('token')), newPassword: PASSWORD }) });
    const staffLogin = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: staffEmail, password: PASSWORD }) });
    const staffToken = staffLogin.body.token;
    // A second booking for staff to check in.
    const slot2 = slots.find((s) => s.start_time === '17:00');
    const b2 = await api('/bookings', { method: 'POST', headers: bearer(playerToken), body: JSON.stringify({ slot_id: slot2.id, payment_method: 'cash', idempotency_key: crypto.randomUUID() }) });
    const bid2 = String(b2.body.booking.id);
    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const staff = await staffCtx.newPage();
    pages.push(staff);
    watch(staff, 'staff');
    await login(staff, staffEmail);
    await staff.goto(`${base}/bookings/${bid2}`);
    await staff.getByRole('button', { name: 'Confirm booking' }).first().click({ timeout: 15000 });
    await staff.getByRole('dialog', { name: 'Confirm this booking?' }).getByRole('button', { name: 'Confirm booking' }).click();
    await staff.getByText('has been notified').waitFor({ timeout: 10000 });
    psql(`update slots set slot_date=(app_now()+interval '10 minutes')::date, start_time=date_trunc('minute', app_now()+interval '100 minutes')::time, end_time=date_trunc('minute', app_now()+interval '160 minutes')::time where slot_id=${slot2.id}`);
    const token2 = psql(`select token from booking_check_ins where booking_id=${bid2}`);
    const early = await api(`/bookings/${bid2}/check-in`, { method: 'POST', headers: bearer(staffToken), body: JSON.stringify({ token: token2 }) });
    check('staff: check-in before the window is refused (too_early)', early.status === 409 && early.body.errors.reason === 'too_early');
    psql(`update slots set start_time=date_trunc('minute', app_now()-interval '30 minutes')::time, end_time=date_trunc('minute', app_now()+interval '15 minutes')::time, slot_date=(app_now()-interval '30 minutes')::date where slot_id=${slot2.id}`);
    await staff.goto(`${base}/bookings/${bid2}`);
    await staff.getByLabel('Player’s check-in code').fill(token2);
    await staff.getByRole('button', { name: 'Verify & check in' }).click();
    await staff.getByText(/Checked in/).first().waitFor({ timeout: 10000 });
    check('staff: verifies a code at their venue', psql(`select verified_at is not null from booking_check_ins where booking_id=${bid2}`) === 't');
    check('staff: cannot open payments or refunds', (await api('/payments', { headers: bearer(staffToken) })).status === 403);
    check('staff: cannot edit the venue', (await api(`/grounds/${groundId}`, { method: 'PUT', headers: bearer(staffToken), body: JSON.stringify({ name: 'x' }) })).status === 403);
    await staffCtx.close();

    // ------------------------------------------------------------ adversarial
    step = 'adversarial';
    const other = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Other Player', email: `other.${stamp}@matchify.pk`, phone: `0312${String(stamp).padStart(7, '0')}`, password: PASSWORD, role: 'player' }) });
    const otherOwner = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Other Owner', email: `oo.${stamp}@matchify.pk`, phone: `0313${String(stamp).padStart(7, '0')}`, password: PASSWORD, role: 'ground_owner' }) });
    check('another player cannot read the booking', (await api(`/bookings/${bid}`, { headers: bearer(other.body.token) })).status === 404);
    check('another owner cannot read the booking', (await api(`/bookings/${bid}`, { headers: bearer(otherOwner.body.token) })).status === 404);
    check('another owner cannot check it in', (await api(`/bookings/${bid2}/check-in`, { method: 'POST', headers: bearer(otherOwner.body.token), body: JSON.stringify({ token: token2 }) })).status === 404);
    check('a player cannot check themselves in', (await api(`/bookings/${bid2}/check-in`, { method: 'POST', headers: bearer(playerToken), body: JSON.stringify({ token: token2 }) })).status === 403);
    check('another owner cannot mark it paid', (await api(`/bookings/${bid2}/mark-paid`, { method: 'POST', headers: bearer(otherOwner.body.token), body: '{}' })).status === 404);
    check('a player cannot mark it paid', (await api(`/bookings/${bid2}/mark-paid`, { method: 'POST', headers: bearer(playerToken), body: '{}' })).status === 403);
    check('no token: 401', (await api(`/bookings/${bid}`)).status === 401);
    check('forged token: 401', (await api(`/bookings/${bid}`, { headers: bearer('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.x') })).status === 401);
    check('status cannot be set directly', (await api(`/bookings/${bid}`, { method: 'PATCH', headers: bearer(playerToken), body: JSON.stringify({ status: 'completed' }) })).status >= 400);
    check('route: bad coordinates 400', (await api(`/geo/route?facility=${groundId}&mode=car&fromLat=999&fromLng=73`)).status === 400);
    check('route: SQL-ish id 404', (await api(`/geo/route?facility=1%20OR%201=1&mode=car&fromLat=33&fromLng=73`)).status === 404);
    const dupKey = crypto.randomUUID();
    const slot3 = slots.find((s) => s.start_time === '18:00');
    const [d1, d2] = await Promise.all([1, 2].map(() => api('/bookings', { method: 'POST', headers: bearer(playerToken), body: JSON.stringify({ slot_id: slot3.id, payment_method: 'cash', idempotency_key: dupKey }) })));
    check('duplicate booking request (same key, at once): one booking', psql(`select count(*) from bookings where slot_id=${slot3.id} and booking_status<>'Cancelled'`) === '1', `${d1.status}/${d2.status}`);
    const race = await api('/bookings', { method: 'POST', headers: bearer(other.body.token), body: JSON.stringify({ slot_id: slot3.id, payment_method: 'cash', idempotency_key: crypto.randomUUID() }) });
    check('double booking of a taken slot refused', race.status === 409, String(race.status));

    // ------------------------------------------------------------ notifications and email (MAIL_MODE=log)
    step = 'notifications';
    const titles = psql(`select string_agg(title, '|' order by notification_id) from notifications where related_booking_id=${bid} and user_id=(select user_id from users where email='${playerEmail}')`);
    check('player notified: requested, confirmed, checked in, payment received', ['Booking requested', 'Booking confirmed', 'Checked in', 'Payment received'].every((t) => titles.includes(t)), titles);
    check('owner notified of the new booking', psql(`select count(*) from notifications where related_booking_id=${bid} and title='New booking received' and user_id=(select user_id from users where email='${ownerEmail}')`) === '1');
    check('no notification contains the code', psql(`select count(*) from notifications where message like '%${token}%' or message like '%${shown}%'`) === '0');
    // The email sweep runs every minute.
    let mails = '';
    for (let i = 0; i < 15 && !mails.includes('Matchify: Payment received'); i++) {
      await new Promise((r) => setTimeout(r, 6000));
      mails = fs.readFileSync(apiLog, 'utf8').split(`To <${playerEmail}>`).slice(1).join('\n');
    }
    check('emails to the player: confirmed (with check-in instructions), checked in, payment received', /Matchify: Booking confirmed[\s\S]*check-in code from this booking/.test(mails) && mails.includes('Matchify: Checked in') && mails.includes('Matchify: Payment received'));
    check('no email contains the code', !fs.readFileSync(apiLog, 'utf8').includes(token) && !fs.readFileSync(apiLog, 'utf8').includes(shown));
    const emailedOnce = psql(`select count(*) from notifications where related_booking_id=${bid} and emailed_at is not null and email_attempts=1 and title='Booking confirmed' and user_id=(select user_id from users where email='${playerEmail}')`);
    check('each email sent once', emailedOnce === '1');
  } catch (e) {
    check(`journey step "${step}" completed`, false, e.message.split('\n')[0]);
    for (const [i, p] of pages.entries()) await p.screenshot({ path: `${shots}/m-fail-${i}.png`, fullPage: true }).catch(() => {});
  }
  check('no page errors or console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
  console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
})();

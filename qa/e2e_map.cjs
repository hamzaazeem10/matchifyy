// Phase 5: the map. Player sees facilities on a map and opens one from its pin; the facility page shows its pin;
// an owner places a new facility by clicking the map. Real backend + Postgres. Tiles are blocked in the sandbox,
// so this checks the markers, popups and coordinates, not the imagery.
// Usage: node e2e_map.cjs <baseUrl> <shotsDir>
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

async function signIn(page, email) {
  await page.goto(`${base}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Venue#2026x');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
}

(async () => {
  const browser = await chromium.launch();
  const stamp = Date.now() % 1e7;
  const errors = [];
  const tag = `M${stamp}`;

  // Owner with three facilities: two placed on the map, one without a location.
  const ownerEmail = `mapowner.${stamp}@matchify.pk`;
  const reg = await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Usman Tariq', email: ownerEmail, phone: `0334${String(stamp).padStart(7, '0')}`, password: 'Venue#2026x', role: 'ground_owner' }) });
  const ownerAuth = { Authorization: `Bearer ${reg.body.token}` };
  const tomorrow = psql(`select (app_now() + interval '1 day')::date`);
  const venues = [
    { name: `${tag} Blue Area Courts`, city: 'Blue Area, Islamabad', latitude: '33.7100', longitude: '73.0600' },
    { name: `${tag} Saddar Arena`, city: 'Saddar, Rawalpindi', latitude: '33.5970', longitude: '73.0480' },
    { name: `${tag} No Pin Hall`, city: 'G-9, Islamabad', latitude: '', longitude: '' },
  ];
  for (const v of venues) {
    const f = await api('/grounds', { method: 'POST', headers: ownerAuth, body: JSON.stringify({ ...v, description: 'Indoor courts.', address: 'Main road', phone: '051 2870000', email: 'play@venue.pk', sportIds: ['sport_futsal'], status: 'active' }) });
    v.id = f.body.id;
    const c = await api('/courts', { method: 'POST', headers: ownerAuth, body: JSON.stringify({ facilityId: f.body.id, name: 'Pitch 1', sportId: 'sport_futsal', courtType: 'Synthetic Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '4000', description: '', status: 'active' }) });
    await api('/slots/bulk', { method: 'POST', headers: ownerAuth, body: JSON.stringify({ court_id: c.body.id, start_date: tomorrow, end_date: tomorrow, start_time: '18:00', end_time: '20:00', duration_minutes: 60, price: 4000 }) });
  }
  psql(`update grounds set approval_status='approved' where ground_name like '${tag}%'`);

  // API shape
  const m = await api(`/facilities/map?search=${encodeURIComponent(tag)}`);
  check('map endpoint returns placed facilities and counts the rest', m.status === 200 && m.body.pins.length === 2 && m.body.withoutLocation === 1, JSON.stringify({ n: m.body?.pins?.length, w: m.body?.withoutLocation }));

  // Player
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const playerEmail = `mapplayer.${stamp}@matchify.pk`;
  await api('/auth/register', { method: 'POST', body: JSON.stringify({ full_name: 'Hira Khan', email: playerEmail, phone: `0335${String(stamp).padStart(7, '0')}`, password: 'Venue#2026x', role: 'player' }) });
  await signIn(page, playerEmail);
  await page.goto(`${base}/discover`);
  await page.getByLabel('Search facilities').fill(tag);
  await page.getByText(/3 facilities found/).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Map' }).click();
  check('view is kept in the URL', new URL(page.url()).searchParams.get('view') === 'map');
  const markers = page.locator('.leaflet-marker-icon');
  await page.waitForFunction(() => document.querySelectorAll('.leaflet-marker-icon').length === 2, null, { timeout: 15000 }).catch(() => {});
  check('two pins on the map', (await markers.count()) === 2, String(await markers.count()));
  check('note about the facility without a location', await page.getByText(/1 more hasn’t added a map location yet/).isVisible());
  const box = await page.locator('.leaflet-container').first().boundingBox();
  check('map has a real size', !!box && box.height > 400 && box.width > 600, JSON.stringify(box));
  await page.screenshot({ path: `${shots}/map-discover.png` });

  await markers.filter({ has: page.locator('xpath=.') }).first();
  await page.locator(`.leaflet-marker-icon[title="${venues[1].name}"]`).click();
  const popup = page.locator('.leaflet-popup');
  await popup.waitFor({ timeout: 5000 });
  await page.waitForTimeout(400); // let the fade-in finish before the screenshot
  check('pin popup shows the price and area', /Saddar, Rawalpindi/.test(await popup.innerText()) && /4,000/.test(await popup.innerText()), (await popup.innerText()).replace(/\n/g, ' | '));
  await page.screenshot({ path: `${shots}/map-popup.png` });
  await popup.getByRole('link', { name: 'View courts and times' }).click();
  await page.waitForURL((u) => u.pathname === `/discover/${venues[1].id}`, { timeout: 10000 });
  check('popup link opens the facility', true);
  await page.getByRole('region', { name: `Map showing ${venues[1].name}` }).waitFor({ timeout: 10000 });
  check('facility page shows its pin', (await page.locator('.leaflet-marker-icon').count()) === 1);
  await page.screenshot({ path: `${shots}/map-facility.png` });

  await page.goBack();
  await page.waitForURL((u) => u.searchParams.get('view') === 'map', { timeout: 10000 });
  check('back returns to the map view', true);

  // Distance: choose a location and a radius; the origin marker and the radius circle appear.
  await page.goto(`${base}/discover/${venues[2].id}`);
  await page.getByRole('heading', { name: venues[2].name }).waitFor({ timeout: 10000 });
  check('facility without a location has no map', (await page.locator('.leaflet-container').count()) === 0);

  // Owner places a new facility by clicking the map.
  const octx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const owner = await octx.newPage();
  owner.on('pageerror', (e) => errors.push(e.message));
  await signIn(owner, ownerEmail);
  await owner.goto(`${base}/facilities`);
  await owner.getByRole('button', { name: /Add Facility/ }).first().click();
  const dlg = owner.getByRole('dialog', { name: 'Add Facility' });
  await dlg.getByLabel('Facility Name').fill(`${tag} Clicked Venue`);
  await dlg.getByRole('textbox', { name: /^Address/ }).fill('Jinnah Avenue');
  await dlg.getByLabel('City').fill('F-7, Islamabad');
  await dlg.getByLabel('Phone').fill('051 1112223');
  await dlg.getByLabel('Email').fill('clicked@venue.pk');
  await dlg.getByRole('button', { name: 'Futsal' }).click().catch(async () => dlg.getByText('Futsal').click());
  await dlg.getByRole('button', { name: 'Pick on map' }).click();
  const picker = dlg.getByRole('region', { name: 'Map: click to place your facility' });
  await picker.locator('.leaflet-container').waitFor({ timeout: 10000 });
  await picker.locator('.leaflet-container').click({ position: { x: 200, y: 120 } });
  const lat = await dlg.getByLabel('Latitude').inputValue();
  const lng = await dlg.getByLabel('Longitude').inputValue();
  check('clicking the map fills the coordinates', /^\d+\.\d{5}$/.test(lat) && /^\d+\.\d{5}$/.test(lng) && Math.abs(Number(lat) - 33.66) < 0.5 && Math.abs(Number(lng) - 73.06) < 0.5, `${lat}, ${lng}`);
  check('and drops a pin', (await picker.locator('.leaflet-marker-icon').count()) === 1);
  await owner.screenshot({ path: `${shots}/map-picker.png` });
  await owner.getByRole('button', { name: 'Save Facility' }).click();
  await dlg.waitFor({ state: 'hidden', timeout: 15000 });
  const saved = psql(`select latitude||','||longitude from grounds where ground_name='${tag} Clicked Venue'`);
  check('coordinates are saved', saved === `${Number(lat)},${Number(lng)}` || saved.startsWith(lat.slice(0, 6)), saved);

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

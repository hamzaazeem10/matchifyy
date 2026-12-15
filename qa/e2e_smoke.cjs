// Smoke test: every page of every role, signed in with real accounts against the real backend.
// Fails on any failed /api request (4xx/5xx), an error state on the page, or a page error.
// Usage: node e2e_smoke.cjs <baseUrl> <shotsDir> [apiLog]
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const [base, shots] = process.argv.slice(2);
const psql = (sql) => execSync(`psql -h /var/tmp -p 54329 -U postgres -d ${process.env.E2E_DB || 'mdev'} -Atc "${sql.replace(/"/g, '\\"')}"`).toString().trim();
const PASSWORD = 'Venue#2026x';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const PAGES = {
 "player": [
  "/dashboard",
  "/discover",
  "/recommendations",
  "/explore",
  "/matches",
  "/teams",
  "/rivals",
  "/tournaments",
  "/my-bookings",
  "/events",
  "/players",
  "/history",
  "/scoring",
  "/how-ai-works",
  "/notifications",
  "/settings/profile",
  "/settings/account",
  "/settings/security",
  "/settings/notifications",
  "/settings/sports",
  "/support"
 ],
 "team_captain": [
  "/dashboard",
  "/discover",
  "/recommendations",
  "/matches",
  "/teams",
  "/rivals",
  "/tournaments",
  "/my-bookings",
  "/events",
  "/players",
  "/history",
  "/scoring",
  "/notifications",
  "/settings/sports"
 ],
 "ground_owner": [
  "/dashboard",
  "/facilities",
  "/courts",
  "/schedule",
  "/slots",
  "/bookings",
  "/tournaments",
  "/payments",
  "/pricing",
  "/staff",
  "/adverts",
  "/analytics",
  "/reports",
  "/how-ai-works",
  "/notifications",
  "/settings/profile",
  "/settings/account",
  "/support"
 ],
 "facility_staff": [
  "/dashboard",
  "/schedule",
  "/bookings",
  "/notifications",
  "/settings/profile",
  "/settings/security"
 ],
 "admin": [
  "/dashboard",
  "/admin/users",
  "/admin/facilities",
  "/admin/reviews",
  "/admin/adverts",
  "/admin/ai",
  "/admin/policies",
  "/admin/admins",
  "/support",
  "/analytics",
  "/reports",
  "/how-ai-works",
  "/notifications",
  "/settings/profile"
 ]
};
const apiLog = process.argv[4] || '/tmp/api.log';

(async () => {
  const browser = await chromium.launch();
  const stamp = Date.now() % 1e7;
  let phone = 0;
  let ownerToken = null;
  for (const role of Object.keys(PAGES)) {
    const email = `smoke.${role}.${stamp}@matchify.pk`;
    if (role === 'facility_staff') {
      // Staff can't register: the smoke owner adds them, and they choose a password from the emailed link.
      const json = { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` };
      const f = await (await fetch(`${base}/api/grounds`, { method: 'POST', headers: json, body: JSON.stringify({ name: `Smoke Arena ${stamp}`, description: '', address: 'Main road', city: 'F-7, Islamabad', phone: '051 2000000', email: 'smoke@arena.pk', sportIds: ['sport_futsal'], status: 'active' }) })).json();
      const add = await fetch(`${base}/api/staff`, { method: 'POST', headers: json, body: JSON.stringify({ fullName: 'Smoke Desk', email, phone: `034${phone++}${String(stamp).padStart(7, '0')}`, facilityIds: [f.id] }) });
      if (add.status !== 201) throw new Error(`add staff: ${await add.text()}`);
      await new Promise((r) => setTimeout(r, 300));
      const log = require('fs').readFileSync(apiLog, 'utf8');
      const link = [...log.matchAll(new RegExp(`To <${email.replace(/\./g, '\\.')}>[\\s\\S]*?(http\\S+invite=1)`, 'g'))].at(-1)?.[1];
      if (!link) throw new Error('no staff invitation in the API log');
      const token = decodeURIComponent(new URL(link).searchParams.get('token'));
      const set = await fetch(`${base}/api/auth/reset-password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, newPassword: PASSWORD }) });
      if (set.status !== 200) throw new Error(`staff password: ${await set.text()}`);
    } else {
      const res = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: `Smoke ${role}`, email, phone: `034${phone++}${String(stamp).padStart(7, '0')}`, password: PASSWORD, role: role === 'admin' ? 'player' : role }),
      });
      if (res.status !== 201) throw new Error(`register ${role}: ${await res.text()}`);
      const { user, token } = await res.json();
      if (role === 'ground_owner') ownerToken = token;
      if (role === 'admin') psql(`insert into user_roles (user_id, role_id) select ${user.id}, role_id from roles where role_name='Admin'`);
    }

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const failures = [];
    page.on('pageerror', (e) => failures.push(`page error: ${e.message}`));
    page.on('response', (r) => {
      const url = r.url();
      if (url.includes('/api/') && r.status() >= 400 && !url.endsWith('/auth/refresh')) failures.push(`${r.status()} ${r.request().method()} ${url.replace(base, '')}`);
    });
    await page.goto(`${base}/login`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });

    for (const path of PAGES[role]) {
      const before = failures.length;
      await page.goto(`${base}${path}`);
      // Not "networkidle": the live notification stream keeps a connection open on purpose.
      await page.waitForTimeout(1800);
      const errorState = await page.getByText(/We couldn.t load|Something went wrong/).count();
      const fresh = failures.slice(before);
      const ok = fresh.length === 0 && errorState === 0;
      if (!ok) await page.screenshot({ path: `${shots}/smoke-${role}-${path.replace(/\//g, '_')}.png`, fullPage: true });
      check(`${role} ${path}`, ok, [...fresh, ...(errorState ? ['error state shown'] : [])].join(' | '));
    }
    await context.close();
  }
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('Smoke crashed:', e.message.split('\n').slice(0, 6).join('\n'));
  process.exit(2);
});

// Real browser + real backend + real Postgres. Usage: node e2e_auth.cjs <baseUrl> <serverLogPath> <shotsDir>
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');

const [base, serverLog, shots] = process.argv.slice(2);
const psql = (sql) =>
  execSync(`psql -h /var/tmp -p 54329 -U postgres -d ${process.env.E2E_DB || 'mdev'} -Atc "${sql.replace(/"/g, '\\"')}"`).toString().trim();

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));

  const stamp = Date.now() % 1e7;
  const email = `bilal.${stamp}@matchify.pk`;
  const phone = `0312${String(stamp).padStart(7, '0')}`;

  // 1. Register through the UI
  await page.goto(`${base}/register`);
  await page.getByLabel('Full name').fill('Bilal Khan');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Phone').fill(phone);
  await page.getByLabel('Password', { exact: true }).fill('Padel#2026x');
  await page.getByLabel('Confirm password').fill('Padel#2026x');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/register'), { timeout: 15000 });
  const dbUser = psql(`select first_name||' '||last_name||' | '||phone from users where email='${email}'`);
  check('register creates the user in Postgres', dbUser === `Bilal Khan | +92${phone.slice(1)}`, dbUser);
  // The access token lives in memory only; storage holds just the public profile ("remember me" = localStorage).
  const afterRegister = await page.evaluate(() => ({ session: localStorage.getItem('matchify_session'), token: localStorage.getItem('matchify_token') ?? sessionStorage.getItem('matchify_token') }));
  check('session stored without the access token', !!afterRegister.session && !afterRegister.session.includes('token') && !afterRegister.token);
  await page.screenshot({ path: `${shots}/1-after-register.png` });

  // 2. Profile comes from the backend
  await page.goto(`${base}/settings/profile`);
  await page.getByLabel('Full name').waitFor();
  await page.waitForFunction(() => document.querySelector('input[type=email]')?.value?.includes('@'));
  check('profile page loads real profile', (await page.getByLabel('Full name').inputValue()) === 'Bilal Khan');

  // 3. Sessions list comes from the backend
  await page.goto(`${base}/settings/security`);
  const deviceRow = page.getByText(/ on Linux/).first();
  const listed = await deviceRow.waitFor({ timeout: 10000 }).then(() => true, () => false);
  check('security page lists the real session', listed, listed ? await deviceRow.innerText() : '');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/2-sessions.png` });

  // 4. Revoke the session server-side: the next API call must send the user to sign in
  psql(`update user_sessions set revoked_at = now() where user_id = (select user_id from users where email='${email}')`);
  await page.goto(`${base}/settings/profile`);
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor({ timeout: 15000 });
  const notice = await page.getByRole('status').first().innerText().catch(() => '');
  check('revoked session returns to sign in with an explanation', /session has ended/i.test(notice), notice);
  check('demo logins hidden in live mode', (await page.getByText('Or explore the demo').count()) === 0);
  await page.screenshot({ path: `${shots}/3-session-ended.png` });

  // 5. Forgot password -> link from the server log -> reset
  await page.goto(`${base}/forgot-password`);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor();
  await page.waitForTimeout(300);
  const link = fs
    .readFileSync(serverLog, 'utf8')
    .split('\n')
    .filter((l) => l.includes(email))
    .pop()
    ?.match(/(http\S+reset-password\?token=\S+)/)?.[1];
  check('reset email produced a link', !!link);
  const resetUrl = link.replace(/^https?:\/\/[^/]+/, base);
  await page.goto(resetUrl);
  await page.getByLabel('New password', { exact: true }).fill('Cricket#2027y');
  await page.getByLabel('Confirm new password').fill('Cricket#2027y');
  await page.getByRole('button', { name: 'Update password' }).click();
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
  check('reset returns to sign in', true);

  // 6. Old password refused, new one works; not remembered -> sessionStorage
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Padel#2026x');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const err = await page.getByRole('alert').innerText({ timeout: 10000 });
  check('old password refused', /Invalid email or password/.test(err), err);

  await page.getByLabel('Password', { exact: true }).fill('Cricket#2027y');
  await page.getByLabel('Remember me on this device').uncheck();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  const stored = await page.evaluate(() => ({
    local: localStorage.getItem('matchify_session'),
    tab: sessionStorage.getItem('matchify_session'),
  }));
  check('sign in without "remember me" keeps the session in the tab only', !stored.local && !!stored.tab);

  // 7. A bad access token (here one left in storage by an older version) is replaced via the httpOnly cookie
  await page.evaluate(() => {
    const s = JSON.parse(sessionStorage.getItem('matchify_session'));
    sessionStorage.setItem('matchify_session', JSON.stringify({ ...s, token: 'expired.or.garbage' }));
  });
  await page.goto(`${base}/settings/profile`);
  await page.getByLabel('Full name').waitFor();
  await page.waitForFunction(() => document.querySelector('input[type=email]')?.value?.includes('@'), null, { timeout: 10000 });
  const refreshed = await page.evaluate(() => sessionStorage.getItem('matchify_session'));
  check('bad access token is replaced by a refresh, user stays signed in', !!refreshed && !refreshed.includes('expired.or.garbage') && page.url().includes('/settings/profile'));
  const cookies = await context.cookies();
  const rc = cookies.find((c) => c.name === 'mf_refresh');
  check('refresh cookie is httpOnly and not readable by scripts', !!rc && rc.httpOnly && !(await page.evaluate(() => document.cookie.includes('mf_refresh'))));

  // 8. Sign out revokes server-side
  await page.goto(`${base}/settings/account`);
  await page.getByRole('button', { name: 'Log out' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Confirm Logout' });
  await dialog.waitFor();
  check('log out asks for confirmation', (await dialog.getByText('Are you sure you want to log out of your Matchify account?').count()) === 1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await dialog.waitFor({ state: 'detached' });
  check('cancel keeps the person signed in', page.url().includes('/settings/account'));
  await page.getByRole('button', { name: 'Log out' }).first().click();
  await dialog.getByRole('button', { name: 'Yes, Log Out' }).click();
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);
  const active = psql(`select count(*) from user_sessions s join users u using (user_id) where u.email='${email}' and s.revoked_at is null`);
  check('sign out revokes the session in the database', active === '0', `active sessions: ${active}`);

  const relevantErrors = consoleErrors.filter((e) => !/401|Failed to load resource/.test(e));
  check('no unexpected console errors', relevantErrors.length === 0, relevantErrors.slice(0, 3).join(' | '));

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('E2E crashed:', e.message);
  process.exit(2);
});

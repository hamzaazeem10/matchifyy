// Keyboard QA in real Chromium: Tab through each page and check every stop is visible, shows a focus indicator,
// and that focus never gets stuck; then the main flows by keyboard only (sign in, open the assistant and close it
// with Escape, open a booking drawer and close it).
// Usage: node qa_keyboard.cjs <baseUrl>
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const base = process.argv[2];
const psql = (sql) => execSync(`psql -h /var/tmp -p 54329 -U postgres -d ${process.env.E2E_DB || 'mdev'} -qAtc "${sql.replace(/"/g, '\\"')}"`).toString().trim();
const latest = (like) => psql(`select email from users where email like '${like}' order by user_id desc limit 1`);
const issues = [];

async function tabWalk(page, where, stops = 60) {
  const seen = [];
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { body: true };
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none');
      return {
        id: `${el.tagName.toLowerCase()}[${(el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '').trim().slice(0, 30)}]`,
        visible: r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0',
        ring,
      };
    });
    if (info.body) continue;
    if (!info.visible && !/Skip to/.test(info.id)) issues.push(`${where}: focus on an invisible element ${info.id}`);
    if (info.visible && !info.ring) issues.push(`${where}: no focus indicator on ${info.id}`);
    seen.push(info.id);
  }
  const distinct = new Set(seen).size;
  if (seen.length > 10 && distinct < 3) issues.push(`${where}: focus seems stuck (${[...new Set(seen)].join(', ')})`);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  // Sign in with the keyboard only.
  await page.goto(`${base}/login`);
  await page.getByLabel('Email').waitFor();
  await page.waitForTimeout(500);
  await page.getByLabel('Email').focus();
  await page.keyboard.type(latest('p7.kamran.%'));
  await page.keyboard.press('Tab'); // "Forgot password?" sits between the fields, as it does visually
  await page.keyboard.press('Tab');
  await page.keyboard.type('Venue#2026x');
  await page.keyboard.press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 }).catch(() => issues.push('sign-in with Enter did not work'));
  for (const path of ['/dashboard', '/bookings', '/schedule', '/analytics', '/pricing']) {
    await page.goto(`${base}${path}`);
    await page.waitForTimeout(1800);
    await tabWalk(page, `owner ${path}`);
  }
  // Booking drawer: open from the list with Enter, close with Escape, focus returns.
  await page.goto(`${base}/bookings`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '/tmp/qa/kb-bookings.png' });
  await page.getByRole('button', { name: /^Open booking BK-/ }).first().focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog').first();
  await drawer.waitFor({ timeout: 10000 }).catch(() => issues.push('booking drawer did not open with Enter'));
  await tabWalk(page, 'owner booking drawer', 25);
  const inside = await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'));
  if (!inside) issues.push('focus left the open booking drawer (no focus trap)');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  if (await page.getByRole('dialog').count()) issues.push('Escape did not close the booking drawer');
  const back = await page.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 30));
  if (!/BK-/.test(back ?? '')) issues.push(`focus did not return to the booking after closing (on "${back}")`);
  // The assistant: open, type, Escape closes and focus returns to the launcher.
  await page.getByRole('button', { name: 'Open the Matchify assistant' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Matchify assistant' }).waitFor({ timeout: 10000 });
  const typing = await page.evaluate(() => document.activeElement?.id);
  if (typing !== 'assistant-input') issues.push('assistant did not put focus in the message box');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const afterChat = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  if (afterChat !== 'Open the Matchify assistant') issues.push(`after closing the assistant, focus is on "${afterChat}"`);

  // Player pages.
  const p2 = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await p2.goto(`${base}/login`);
  await p2.getByLabel('Email').fill(latest('p7.zara.%'));
  await p2.getByLabel('Password', { exact: true }).fill('Venue#2026x');
  await p2.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p2.waitForURL((u) => !u.pathname.startsWith('/login'));
  const ground = psql(`select g.ground_id from grounds g join users u on u.user_id=g.owner_id where u.email like 'p7.kamran.%' order by g.ground_id desc limit 1`);
  for (const path of ['/dashboard', '/discover', `/book/${ground}`, '/matches', '/rivals']) {
    await p2.goto(`${base}${path}`);
    await p2.waitForTimeout(1800);
    await tabWalk(p2, `player ${path}`);
  }
  await browser.close();
  console.log([...new Set(issues)].join('\n') || 'no keyboard issues');
})().catch((e) => {
  console.error('crashed:', e.message.split('\n').slice(0, 5).join('\n'));
  process.exit(2);
});

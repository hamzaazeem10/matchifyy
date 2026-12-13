// QA on phone, small-phone, tablet and desktop sizes, in real Chromium, with accounts that have real data.
// For each page: horizontal overflow, content cut off at the right edge, tap targets under 24×24 px (WCAG 2.2 AA),
// axe-core including colour contrast (which jsdom can't check), and page errors.
// Usage: node qa_devices.cjs <baseUrl> <shotsDir>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');

const [base, shots] = process.argv.slice(2);
const psql = (sql) => execSync(`psql -h /var/tmp -p 54329 -U postgres -d ${process.env.E2E_DB || 'mdev'} -qAtc "${sql.replace(/"/g, '\\"')}"`).toString().trim();
const AXE = fs.readFileSync(require.resolve('axe-core', { paths: ['/home/claude/m/matchify-web'] }).replace(/index\.js$/, 'axe.min.js'), 'utf8');
const PASSWORD = 'Venue#2026x';
const latest = (like) => psql(`select email from users where email like '${like}' order by user_id desc limit 1`);

const VIEWPORTS = {
  phone: { ...devices['iPhone 13'] },
  'small-phone': { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  tablet: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1366, height: 900 } },
};

(async () => {
  const zara = latest('p7.zara.%');
  const zaraId = psql(`select user_id from users where email='${zara}'`);
  const ground = psql(`select g.ground_id from grounds g join users u on u.user_id=g.owner_id where u.email like 'p7.kamran.%' order by g.ground_id desc limit 1`);
  const match = psql(`select match_id from matches where creator_id=${zaraId} order by match_id desc limit 1`);
  const team = psql(`select team_id from teams order by team_id desc limit 1`);
  const ACCOUNTS = {
    player: [zara, ['/dashboard', '/discover', '/discover?view=map', `/discover/${ground}`, `/book/${ground}`, '/my-bookings', '/wallet', '/matches', `/matches/${match}`, '/teams', `/teams/${team}`, '/tournaments', '/rivals', '/notifications', '/support', `/players/${zaraId}`, '/settings/profile', '/settings/notifications']],
    team_captain: [latest('p7.ali.%'), ['/dashboard', '/rivals', '/teams']],
    ground_owner: [latest('p7.kamran.%'), ['/dashboard', '/facilities', '/courts', '/schedule', '/slots', '/bookings', '/payments', '/analytics', '/reports', '/pricing', '/staff', '/settings/booking']],
    facility_staff: [latest('smoke.facility_staff.%'), ['/dashboard', '/schedule', '/bookings']],
    admin: [latest('p7.nida.%'), ['/dashboard', '/admin/users', '/admin/facilities', '/admin/reviews', '/admin/ai', '/support', '/analytics']],
  };

  const browser = await chromium.launch();
  const issues = [];
  let pagesChecked = 0;
  const contrast = new Map();
  for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
    for (const [role, [email, paths]] of Object.entries(ACCOUNTS)) {
      const ctx = await browser.newContext(vp);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${base}/login`);
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
      for (const path of paths) {
        errors.length = 0;
        await page.goto(`${base}${path}`);
        await page.waitForTimeout(2200);
        pagesChecked++;
        const where = `${vpName} ${role} ${path}`;
        const layout = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const overflow = document.documentElement.scrollWidth - vw;
          const scrollsX = (el) => {
            for (let p = el.parentElement; p; p = p.parentElement) {
              const s = getComputedStyle(p);
              if (/(auto|scroll|hidden|clip)/.test(s.overflowX) && p.scrollWidth > p.clientWidth - 1) return true;
            }
            return false;
          };
          const cut = [];
          const small = [];
          const targets = [];
          for (const el of document.querySelectorAll('body *')) {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            const s = getComputedStyle(el);
            if (s.visibility === 'hidden' || s.position === 'fixed') continue;
            if (r.right > vw + 1 && !scrollsX(el) && el.children.length === 0 && el.textContent.trim()) cut.push(`${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 40)}" right=${Math.round(r.right)}`);
            if (el.matches('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=switch]') && el.getAttribute('aria-hidden') !== 'true') {
              // A control inside a <label> is hit through the label too: measure the label.
              const label = el.closest('label');
              const box = label ? label.getBoundingClientRect() : r;
              const inline = el.tagName === 'A' && s.display === 'inline';
              targets.push({ el, box, inline, name: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '').trim().slice(0, 30) });
            }
          }
          // WCAG 2.5.8 (AA): at least 24×24, or a 24 px circle on its centre touches no other target (spacing exception).
          const dist = (cx, cy, b) => Math.hypot(Math.max(b.left - cx, 0, cx - b.right), Math.max(b.top - cy, 0, cy - b.bottom));
          for (const t of targets) {
            if (t.inline || (t.box.width >= 24 && t.box.height >= 24)) continue;
            const cx = (t.box.left + t.box.right) / 2;
            const cy = (t.box.top + t.box.bottom) / 2;
            const crowded = targets.some((o) => o !== t && !o.el.contains(t.el) && !t.el.contains(o.el) && dist(cx, cy, o.box) < 12);
            if (crowded) small.push(`${t.el.tagName.toLowerCase()}[${t.name}] ${Math.round(t.box.width)}×${Math.round(t.box.height)}`);
          }
          return { overflow, cut: cut.slice(0, 5), small: [...new Set(small)].slice(0, 8) };
        });
        if (layout.overflow > 1) issues.push(`${where}: page scrolls sideways by ${layout.overflow}px`);
        if (layout.cut.length) issues.push(`${where}: cut off: ${layout.cut.join('; ')}`);
        if (layout.small.length && vpName !== 'desktop') issues.push(`${where}: small tap targets: ${layout.small.join('; ')}`);
        if (vpName === 'desktop' || vpName === 'phone') {
          await page.addScriptTag({ content: AXE });
          const v = await page.evaluate(async () => {
            const r = await window.axe.run(document, { resultTypes: ['violations'] });
            return r.violations.map((x) => ({ id: x.id, impact: x.impact, nodes: x.nodes.slice(0, 4).map((n) => `${n.target.join(' ')} :: ${(n.failureSummary || '').split('\n').slice(1, 2).join('').trim()}`) }));
          });
          for (const x of v) {
            if (x.id === 'color-contrast') for (const n of x.nodes) contrast.set(n, (contrast.get(n) ?? 0) + 1);
            else issues.push(`${where}: axe ${x.id} (${x.impact}): ${x.nodes.join(' | ')}`);
          }
        }
        if (errors.length) issues.push(`${where}: page error: ${errors.join(' | ')}`);
        if (vpName === 'phone') await page.screenshot({ path: `${shots}/qa-${role}${path.replace(/[/?=]/g, '_')}.png`, fullPage: true });
      }
      await ctx.close();
    }
  }
  await browser.close();
  for (const [n, c] of contrast) issues.push(`contrast (${c}×): ${n}`);
  console.log(issues.join('\n'));
  console.log(`\n${pagesChecked} page views checked, ${issues.length} issues`);
})().catch((e) => {
  console.error('QA crashed:', e.message.split('\n').slice(0, 6).join('\n'));
  process.exit(2);
});

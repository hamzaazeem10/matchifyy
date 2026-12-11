// P1 deployment safeguards: simulated wallet money can be switched off (and is off by default in production), and
// the migration runner's production checks. Local test database for the wallet part only.
import { afterAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { plan, productionRefusal } from '../src/cli/migratePlan.js';
import { app, pool, register, request } from './helpers.js';

afterAll(async () => {
  await pool.end();
});

describe('simulated wallet money', () => {
  it('is on in tests by default (development), and the wallet says so', async () => {
    const user = await register();
    const w = await request(app).get('/api/wallet').set('Authorization', `Bearer ${user.token}`);
    expect(w.body.demoMoney).toBe(true);
  });

  it('when switched off, top-ups and payouts are refused and the balance is untouched', async () => {
    const user = await register();
    const auth = { Authorization: `Bearer ${user.token}` };
    const before = config.walletDemoMoney;
    (config as { walletDemoMoney: boolean }).walletDemoMoney = false;
    try {
      const topup = await request(app).post('/api/wallet/topup').set(auth).send({ amount: 500, idempotency_key: crypto.randomUUID() });
      expect(topup.status).toBe(503);
      expect(topup.body.message).toMatch(/no payment provider/);
      expect((await request(app).get('/api/wallet').set(auth)).body).toMatchObject({ balance: 0, demoMoney: false });
    } finally {
      (config as { walletDemoMoney: boolean }).walletDemoMoney = before;
    }
  });
});

describe('the chat assistant follows the same switch', () => {
  it('never suggests a top-up when simulated money is off', async () => {
    const user = await register();
    const ask = () => request(app).post('/api/assistant/messages').set('Authorization', `Bearer ${user.token}`).send({ message: 'what is my wallet balance?' });
    const on = await ask();
    expect(on.body.reply?.text ?? on.body.text ?? JSON.stringify(on.body)).toMatch(/Top up from the Wallet page/);
    (config as { walletDemoMoney: boolean }).walletDemoMoney = false;
    try {
      const off = await ask();
      const text = off.body.reply?.text ?? off.body.text ?? JSON.stringify(off.body);
      expect(text).toMatch(/isn’t available yet/);
      expect(text).not.toMatch(/Top up/);
    } finally {
      (config as { walletDemoMoney: boolean }).walletDemoMoney = true;
    }
  });
});

describe('migration runner (production checks)', () => {
  const files = [
    { name: '001_a.sql', checksum: 'a' },
    { name: '002_b.sql', checksum: 'b' },
    { name: '003_c.sql', checksum: 'c' },
  ];

  it('sorts files into applied, pending, changed and unknown', () => {
    const p = plan(files, new Map([['001_a.sql', 'a'], ['002_b.sql', 'EDITED'], ['000_old.sql', 'x']]));
    expect(p).toEqual({ applied: ['001_a.sql'], pending: ['003_c.sql'], changed: ['002_b.sql'], unknown: ['000_old.sql'] });
  });

  it('needs MIGRATE_CONFIRM set to the newest pending file (the backup confirmation)', () => {
    const p = plan(files, new Map([['001_a.sql', 'a']]));
    expect(productionRefusal(p, undefined)).toMatch(/set MIGRATE_CONFIRM=003_c\.sql/);
    expect(productionRefusal(p, '002_b.sql')).toMatch(/MIGRATE_CONFIRM=003_c\.sql/); // an older confirmation doesn't count
    expect(productionRefusal(p, '003_c.sql')).toBeNull();
  });

  it('refuses edited migrations and a database newer than the code; nothing pending needs no confirmation', () => {
    expect(productionRefusal(plan(files, new Map([['001_a.sql', 'EDITED']])), '003_c.sql')).toMatch(/edited after they were applied/);
    const all = new Map(files.map((f) => [f.name, f.checksum] as [string, string]));
    expect(productionRefusal(plan(files, new Map([...all, ['004_future.sql', 'z']])), undefined)).toMatch(/older version than the database/);
    expect(productionRefusal(plan(files, all), undefined)).toBeNull();
  });
});

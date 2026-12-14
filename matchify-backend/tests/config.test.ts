// A new developer copies .env.example, fills in the database and the secret, and the server must start.
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { afterEach, describe, expect, it, vi } from 'vitest';

const example = parse(readFileSync(new URL('../.env.example', import.meta.url)));

async function load(overrides: Record<string, string>) {
  vi.resetModules();
  for (const [key, value] of Object.entries({ ...example, ...overrides })) vi.stubEnv(key, value);
  return (await import('../src/config.js')).config;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('.env.example', () => {
  it('works once the secret is filled in', async () => {
    const config = await load({ JWT_SECRET: 'x'.repeat(40) });
    expect(config.SMTP_SECURE).toBeUndefined();
    expect(config.MAIL_MODE).toBe('log');
  });

  it('still refuses a missing secret and a mistyped setting', async () => {
    await expect(load({ JWT_SECRET: '' })).rejects.toThrow(/JWT_SECRET/);
    await expect(load({ JWT_SECRET: 'x'.repeat(40), SMTP_SECURE: 'yes' })).rejects.toThrow(/SMTP_SECURE/);
  });
});

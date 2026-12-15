import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser } from './helpers.js';
import { config } from '../src/config.js';
import { ensureMainAdmin } from '../src/admin/admins.js';

const as = (s: { token: string }) => ({ Authorization: `Bearer ${s.token}` });
const mutable = config as { ADMIN_EMAIL?: string; ADMIN_PASSWORD?: string };

async function grantAdmin(userId: string) {
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE lower(role_name) = 'admin' ON CONFLICT DO NOTHING`, [userId]);
}

describe('main and junior admins', () => {
  const mainEmail = `main.admin.${Date.now()}@matchify.test`;
  let main: Awaited<ReturnType<typeof register>>;
  let saved: { ADMIN_EMAIL?: string; ADMIN_PASSWORD?: string };

  beforeAll(async () => {
    saved = { ADMIN_EMAIL: mutable.ADMIN_EMAIL, ADMIN_PASSWORD: mutable.ADMIN_PASSWORD };
    // A deliberately weak password: the operator's choice is used as it is, without the strength rules.
    mutable.ADMIN_EMAIL = mainEmail;
    mutable.ADMIN_PASSWORD = 'simple.pass';
    await ensureMainAdmin();
    const login = await request(app).post('/api/auth/login').send({ email: mainEmail, password: 'simple.pass' });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ role: 'admin', admin_level: 'main' });
    main = { ...uniqueUser(), token: login.body.token, user: login.body.user, refresh: '' };
  });

  afterAll(() => {
    mutable.ADMIN_EMAIL = saved.ADMIN_EMAIL;
    mutable.ADMIN_PASSWORD = saved.ADMIN_PASSWORD;
  });

  it('start-up is idempotent and puts the configured password back', async () => {
    await pool.query(`UPDATE users SET password_hash = 'x' WHERE email = $1`, [mainEmail]);
    await ensureMainAdmin();
    await ensureMainAdmin();
    const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users WHERE email = $1', [mainEmail]);
    expect(rows[0]!.n).toBe(1);
    expect((await request(app).post('/api/auth/login').send({ email: mainEmail, password: 'simple.pass' })).status).toBe(200);
  });

  it('the main admin adds a junior admin, who can sign in but cannot manage admins', async () => {
    const email = `junior.${Date.now()}@matchify.test`;
    const weak = await request(app).post('/api/admin/admins').set(as(main)).send({ fullName: 'Junior One', email, password: 'short' });
    expect(weak.status).toBe(422);

    const created = await request(app).post('/api/admin/admins').set(as(main)).send({ fullName: 'Junior One', email, password: 'Junior#2026' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ email, level: 'junior', status: 'active' });

    const list = await request(app).get('/api/admin/admins').set(as(main));
    expect(list.body[0]).toMatchObject({ email: mainEmail, level: 'main' });
    expect(list.body.some((a: { email: string }) => a.email === email)).toBe(true);

    const login = await request(app).post('/api/auth/login').send({ email, password: 'Junior#2026' });
    expect(login.body.user).toMatchObject({ role: 'admin', admin_level: 'junior' });
    const junior = { token: login.body.token as string };
    expect((await request(app).get('/api/admin/users').set(as(junior))).status).toBe(200);
    expect((await request(app).post('/api/admin/admins').set(as(junior)).send({ fullName: 'Nope', email: `nope.${Date.now()}@matchify.test`, password: 'Junior#2026' })).status).toBe(403);
    expect((await request(app).delete(`/api/admin/admins/${main.user.id}`).set(as(junior))).status).toBe(403);

    // Removing takes the role away and signs them out.
    expect((await request(app).delete(`/api/admin/admins/${created.body.id}`).set(as(main))).status).toBe(204);
    expect((await request(app).get('/api/admin/users').set(as(junior))).status).not.toBe(200);
  });

  it('refuses a duplicate email, removing yourself, and non-admins', async () => {
    const player = await register();
    expect((await request(app).post('/api/admin/admins').set(as(main)).send({ fullName: 'Copy', email: player.email, password: 'Junior#2026' })).status).toBe(409);
    expect((await request(app).delete(`/api/admin/admins/${main.user.id}`).set(as(main))).status).toBe(409);
    expect((await request(app).get('/api/admin/admins').set(as(player))).status).toBe(403);
  });

  it('treats an admin made another way as junior while a main admin is configured', async () => {
    const other = await register();
    await grantAdmin(other.user.id);
    const list = await request(app).get('/api/admin/admins').set(as(main));
    expect(list.body.find((a: { email: string }) => a.email === other.email)).toMatchObject({ level: 'junior' });
  });
});

/**
 * Creates an admin account, or grants the admin role to an existing account.
 *   npm run create-admin -- --email admin@matchify.pk --name "Talha Admin"
 * For a new account a strong password is generated and printed once; change it after signing in.
 */
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../auth/passwords.js';
import { findUserByEmail, roleIds, splitName } from '../auth/store.js';
import { pool, withTransaction } from '../db.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg('email')?.trim().toLowerCase();
  const name = arg('name')?.trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Pass --email with a valid address.');

  await withTransaction(async (db) => {
    const [adminRoleId] = await roleIds(['admin'], db);
    const existing = await findUserByEmail(email, db);
    if (existing) {
      await db.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [existing.user_id, adminRoleId]);
      console.info(`Granted the admin role to existing account ${email}.`);
      return;
    }
    if (!name) throw new Error('No account with that email exists; pass --name to create one.');
    const password = `${randomBytes(12).toString('base64url')}!7a`;
    const { first, last } = splitName(name);
    const { rows } = await db.query<{ user_id: string }>(
      `INSERT INTO users (first_name, last_name, email, password_hash, email_verified)
       VALUES ($1, $2, $3, $4, true) RETURNING user_id`,
      [first, last, email, await hashPassword(password)],
    );
    await db.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [rows[0]!.user_id, adminRoleId]);
    console.info(`Created admin ${email}\nTemporary password (shown once): ${password}`);
  });
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

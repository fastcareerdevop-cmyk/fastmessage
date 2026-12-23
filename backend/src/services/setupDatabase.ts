import fs from 'fs';
import path from 'path';
import bcrypt from 'bcrypt';
import { createConnection, type Connection } from 'mariadb';
import { dbConfig, getPrisma } from '../config/db.js';
import { copyFromPostgres } from './copyFromPostgres.js';

const tableNames = async (c: Connection): Promise<string[]> =>
  (await c.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()")).map((r: any) => r.t);

// Creates the tables only when the database has none, so existing data is never touched.
// With OLD_DATABASE_URL set, that first start also copies everything from the old PostgreSQL database.
export async function createTablesIfEmpty(): Promise<boolean> {
  const c = await createConnection({ ...dbConfig(), multipleStatements: true });
  try {
    // One server at a time, in case two start together during a deploy.
    const [lock] = await c.query("SELECT GET_LOCK(CONCAT('fastmessage_setup_', DATABASE()), 600) AS ok");
    if (Number(lock.ok) !== 1) throw new Error('Another server is still setting up the database');
    if ((await tableNames(c)).length > 0) return false;
    try {
      await c.query(fs.readFileSync(path.resolve(process.cwd(), 'prisma/init.sql'), 'utf8'));
      const old = process.env.OLD_DATABASE_URL?.trim();
      if (old) await copyFromPostgres(old, c);
    } catch (err) {
      // The database was empty a moment ago: remove the half-made tables so the next start can retry.
      const made = await tableNames(c);
      await c.query(['SET FOREIGN_KEY_CHECKS = 0', ...made.map((t) => 'DROP TABLE IF EXISTS `' + t + '`'), 'SET FOREIGN_KEY_CHECKS = 1'].join('; '));
      throw err;
    }
    return true;
  } finally {
    await c.end();
  }
}

// Creates the tables on a new database, then makes the admin login match ADMIN_EMAIL and ADMIN_PASSWORD,
// so changing those settings and restarting changes the login. No demo data.
export async function setupNewDatabase() {
  if (await createTablesIfEmpty()) console.log('New database: tables created.');
  const prisma = getPrisma();
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD?.trim();
  const admins = await prisma.user.findMany({ where: { role: 'admin' } });
  if (!email || !password) {
    if (!admins.length) console.warn('No admin account yet: set ADMIN_EMAIL and ADMIN_PASSWORD, then restart.');
    return;
  }
  if (password.length < 10) {
    console.warn('ADMIN_PASSWORD must have at least 10 characters. The admin login was not changed.');
    return;
  }
  const account = await prisma.user.findUnique({ where: { email } });
  // With a single admin, a new ADMIN_EMAIL renames that admin instead of leaving the old login working.
  const target = account ?? (admins.length === 1 ? admins[0] : null);
  if (!target) {
    await prisma.user.create({ data: {
      firstName: 'FAST', lastName: 'Admin', email, password: await bcrypt.hash(password, 10), role: 'admin' } });
    console.log('Admin account created.');
    return;
  }
  const samePassword = await bcrypt.compare(password, target.password);
  if (target.email === email && samePassword && target.role === 'admin' && target.isActive) return;
  await prisma.user.update({ where: { id: target.id }, data: {
    email, role: 'admin', isActive: true, ...(samePassword ? {} : { password: await bcrypt.hash(password, 10) }) } });
  console.log('Admin login updated from ADMIN_EMAIL and ADMIN_PASSWORD.');
}

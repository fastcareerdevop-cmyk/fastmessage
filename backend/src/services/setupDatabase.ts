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

// First start on a new database: tables, then one admin from ADMIN_EMAIL and ADMIN_PASSWORD. No demo data.
export async function setupNewDatabase() {
  if (await createTablesIfEmpty()) console.log('New database: tables created.');
  const prisma = getPrisma();
  if (await prisma.user.count({ where: { role: 'admin' } })) return;
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    console.warn('No admin account yet: set ADMIN_EMAIL and ADMIN_PASSWORD, then restart.');
    return;
  }
  if (password.length < 10) throw new Error('ADMIN_PASSWORD must have at least 10 characters');
  await prisma.user.create({ data: {
    firstName: 'FAST', lastName: 'Admin', email, password: await bcrypt.hash(password, 10), role: 'admin' } });
  console.log('New database: admin account created.');
}

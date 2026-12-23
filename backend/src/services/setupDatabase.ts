import { execSync } from 'child_process';
import path from 'path';
import bcrypt from 'bcrypt';
import type { Pool } from 'pg';
import { getPool, getPrisma } from '../config/db.js';

// Creates the tables only when the database has none, so existing data is never touched.
export async function createTablesIfEmpty(pool: Pool): Promise<boolean> {
  const client = await pool.connect();
  try {
    // One server at a time, in case two start together during a deploy.
    await client.query('SELECT pg_advisory_lock(727274)');
    const { rows } = await client.query("SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'");
    if (rows[0].n > 0) return false;
    const schema = path.resolve(process.cwd(), 'prisma/schema.prisma');
    const sql = execSync(`npx prisma migrate diff --from-empty --to-schema-datamodel "${schema}" --script`, { encoding: 'utf8' });
    await client.query(sql);
    return true;
  } finally {
    await client.query('SELECT pg_advisory_unlock(727274)').catch(() => {});
    client.release();
  }
}

// First start on a new database: tables and one admin from ADMIN_EMAIL and ADMIN_PASSWORD. No demo data.
export async function setupNewDatabase() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return;
  if (await createTablesIfEmpty(await getPool())) console.log('New database: tables created.');
  const prisma = getPrisma();
  if (await prisma.user.count({ where: { role: 'admin' } })) return;
  if (password.length < 10) throw new Error('ADMIN_PASSWORD must have at least 10 characters');
  await prisma.user.create({ data: {
    firstName: 'FAST', lastName: 'Admin', email, password: await bcrypt.hash(password, 10), role: 'admin' } });
  console.log('New database: admin account created.');
}

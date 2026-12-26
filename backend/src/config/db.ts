import { createPool, type Pool, type PoolConfig } from 'mariadb';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '@prisma/client';
import { env } from './env.js';

let poolInstance: Pool | null = null;
let prismaInstance: PrismaClient | null = null;

// DATABASE_URL looks like mysql://user:password@127.0.0.1:3306/database
export function dbConfig(connectionString: string = env.databaseUrl): PoolConfig {
  if (!/^(mysql|mariadb):\/\//.test(connectionString)) {
    throw new Error('DATABASE_URL must be a MariaDB address: mysql://user:password@127.0.0.1:3306/database');
  }
  const url = new URL(connectionString);
  return {
    // Node resolves localhost to IPv6 first, which shared hosts refuse.
    host: url.hostname === 'localhost' ? '127.0.0.1' : url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    timezone: 'Z',
    connectTimeout: 15000,
    acquireTimeout: 20000,
  };
}

// For the hand-written audience SQL: "quoted" names and || work as in standard SQL.
export function getPool(): Pool {
  poolInstance ??= createPool({
    ...dbConfig(),
    connectionLimit: 4,
    bigIntAsNumber: true,
    insertIdAsNumber: true,
    initSql: [
      "SET SESSION sql_mode = CONCAT(@@sql_mode, ',ANSI_QUOTES,PIPES_AS_CONCAT')",
      'SET SESSION group_concat_max_len = 1048576',
    ],
  });
  return poolInstance;
}

// Runs SQL that uses $1, $2 … placeholders; a placeholder may appear more than once.
export async function sqlQuery(sql: string, params: unknown[] = []): Promise<{ rows: any[] }> {
  const values: unknown[] = [];
  const text = sql.replace(/\$(\d+)/g, (_m, n) => {
    values.push(params[Number(n) - 1]);
    return '?';
  });
  const rows = await getPool().query(text, values);
  return { rows: Array.from(rows) };
}

export async function initDatabase(): Promise<PrismaClient> {
  if (prismaInstance) return prismaInstance;
  const adapter = new PrismaMariaDb({ ...dbConfig(), connectionLimit: 8 });
  prismaInstance = new PrismaClient({ adapter });
  await prismaInstance.$connect();
  return prismaInstance;
}

export function getPrisma(): PrismaClient {
  if (!prismaInstance) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return prismaInstance;
}

export async function closeDatabase(): Promise<void> {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
}

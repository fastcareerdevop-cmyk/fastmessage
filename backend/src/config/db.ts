import dns from 'dns';
import { promisify } from 'util';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { env } from './env.js';

const lookupAsync = promisify(dns.lookup);

async function resolveHostnameWithFallback(hostname: string): Promise<string> {
  try {
    const res = await lookupAsync(hostname, { family: 4 });
    return res.address;
  } catch {
    const resolver = new dns.Resolver();
    resolver.setServers(['8.8.8.8', '1.1.1.1']);
    const resolve4 = promisify(resolver.resolve4.bind(resolver));
    const ips = await resolve4(hostname);
    if (!ips || ips.length === 0) {
      throw new Error(`Unable to resolve database host: ${hostname}`);
    }
    return ips[0];
  }
}

let poolInstance: Pool | null = null;
let prismaInstance: PrismaClient | null = null;

export async function createPgPool(connectionString: string = env.databaseUrl): Promise<Pool> {
  const url = new URL(connectionString);
  const originalHost = url.hostname;
  const resolvedIp = await resolveHostnameWithFallback(originalHost);
  const needsSsl =
    url.searchParams.get('sslmode') === 'require' ||
    originalHost.includes('neon.tech') ||
    originalHost.includes('aws');

  return new Pool({
    host: resolvedIp,
    port: Number(url.port || 5432),
    database: url.pathname.replace(/^\//, ''),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: needsSsl
      ? {
          rejectUnauthorized: true,
          servername: originalHost,
        }
      : undefined,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  });
}

export async function initDatabase(): Promise<PrismaClient> {
  if (prismaInstance) return prismaInstance;
  poolInstance = await createPgPool(env.databaseUrl);
  const adapter = new PrismaPg(poolInstance);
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

export async function getPool(): Promise<Pool> {
  if (!poolInstance) {
    poolInstance = await createPgPool(env.databaseUrl);
  }
  return poolInstance;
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

import { Client } from 'pg';
import type { Connection } from 'mariadb';

// Parents before children, so every foreign key finds its row.
const TABLES = ['users', 'courses', 'students', 'orders', 'enrollments', 'lecture_bookings', 'student_attempts',
  'job_candidates', 'inquiries', 'custom_audience_contacts', 'message_templates', 'campaigns',
  'campaign_recipients', 'campaign_logs', 'recipient_preferences', 'communication_settings', 'app_kv'];
const BATCH = 500;

// Copies every row from the old PostgreSQL database, which is only read. All or nothing.
export async function copyFromPostgres(oldUrl: string, to: Connection) {
  const url = new URL(oldUrl);
  const remote = !['localhost', '127.0.0.1'].includes(url.hostname);
  // sslmode in the address would replace the ssl option below.
  for (const k of ['sslmode', 'channel_binding']) url.searchParams.delete(k);
  const from = new Client({ connectionString: url.toString(), ssl: remote ? { rejectUnauthorized: true } : undefined });
  // Prisma keeps UTC in columns without a time zone.
  from.setTypeParser(1114, (v: string) => new Date(v.replace(' ', 'T') + 'Z'));
  await from.connect();
  try {
    // One fixed view of the old data, even if it changes meanwhile.
    await from.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await to.beginTransaction();
    for (const table of TABLES) {
      const { rows: [{ found }] } = await from.query('SELECT to_regclass($1) IS NOT NULL AS found', ['public.' + table]);
      if (!found) continue;
      const cols: Array<{ c: string; t: string }> = (await from.query(
        "SELECT column_name AS c, data_type AS t FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position", [table])).rows;
      const names = cols.map((x) => '`' + x.c + '`').join(', ');
      const insert = 'INSERT INTO `' + table + '` (' + names + ') VALUES (' + cols.map(() => '?').join(', ') + ')';
      await from.query('DECLARE rows_' + table + ' NO SCROLL CURSOR FOR SELECT ' + cols.map((x) => '"' + x.c + '"').join(', ') + ' FROM "' + table + '"');
      let copied = 0;
      for (;;) {
        const { rows } = await from.query('FETCH ' + BATCH + ' FROM rows_' + table);
        if (!rows.length) break;
        await to.batch(insert, rows.map((r: any) => cols.map((x) =>
          r[x.c] !== null && x.t.startsWith('json') ? JSON.stringify(r[x.c]) : r[x.c])));
        copied += rows.length;
      }
      const [{ n }] = await to.query('SELECT COUNT(*) AS n FROM `' + table + '`');
      if (Number(n) !== copied) throw new Error('Copy of ' + table + ' is incomplete: ' + n + ' of ' + copied);
      console.log('Copied ' + table + ': ' + copied);
    }
    await to.commit();
  } catch (err) {
    await to.rollback().catch(() => {});
    throw err;
  } finally {
    await from.end();
  }
}

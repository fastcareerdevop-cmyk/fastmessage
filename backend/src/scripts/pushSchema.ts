import { execSync } from 'child_process';
import path from 'path';
import { createPgPool } from '../config/db.js';
import { env } from '../config/env.js';

async function pushSchema() {
  console.log('Generating DDL from prisma/schema.prisma...');
  const schemaPath = path.resolve(process.cwd(), 'prisma/schema.prisma');
  const sql = execSync(
    `npx prisma migrate diff --from-empty --to-schema-datamodel "${schemaPath}" --script`,
    { encoding: 'utf8' }
  );

  const pool = await createPgPool(env.directUrl || env.databaseUrl);
  try {
    const check = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
    );
    if (check.rows.length > 0) {
      console.log(
        `Database already has ${check.rows.length} tables:`,
        check.rows.map((r: any) => r.table_name).join(', ')
      );
      return;
    }

    console.log('Applying schema DDL to PostgreSQL...');
    await pool.query(sql);
    console.log('Schema pushed successfully!');
  } finally {
    await pool.end();
  }
}

pushSchema().catch((err) => {
  console.error('Failed to push schema:', err);
  process.exit(1);
});

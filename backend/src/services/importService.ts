import { createHash } from 'crypto';
import { z } from 'zod';
import { getPool, sqlQuery } from '../config/db.js';

type ColumnType = 'text' | 'number' | 'date';
// [database column, heading shown, type, other headings accepted in the Excel file]
type Column = [key: string, label: string, type: ColumnType, aliases?: string[]];

const PERSON: Column[] = [
  ['name', 'Name', 'text', ['Student Name', 'Full Name']],
  ['email', 'Email', 'text', ['Email ID', 'Email Address']],
  ['mobile', 'Mobile No', 'text', ['Mobile', 'Mobile Number', 'Phone', 'Phone No']],
  ['city', 'City', 'text'],
  ['pinCode', 'Pin Code', 'text', ['Pin']],
  ['state', 'State', 'text'],
];

// The headings are the only definition of these tables: database, upload page and list all use it.
export const IMPORT_TABLES: Record<string, { label: string; columns: Column[] }> = {
  order_list: {
    label: 'Order List',
    columns: [
      ['sNo', 'S No.', 'number', ['Sr No', 'Serial No']],
      ['orderDate', 'Order Date', 'date'],
      ['orderSource', 'Order Source', 'text', ['Order Sourse']],
      ['course', 'Course', 'text'],
      ['subject', 'Subject', 'text'],
      ['language', 'Language', 'text'],
      ['source', 'Source', 'text'],
      ['orderFor', 'Order For', 'text'],
      ['batchCode', 'Batch Code', 'text'],
      ['lectureBook', 'Lecture/Book', 'text', ['Lecutre/Book']],
      ['bookCode', 'Book Code', 'text'],
      ['bookList', 'Book List', 'text'],
      ['mode', 'Mode', 'text', ['Lecture - GD/PD/Live', 'GD/PD/Live', 'Lecture Mode']],
      ['views', 'Views', 'text', ['Lecture-Views']],
      ['remark', 'Remark', 'text', ['Remarks']],
      ['studentName', 'Student Name', 'text', ['Name']],
      ['email', 'Email ID', 'text', ['Email']],
      ['mobile', 'Mobile No', 'text', ['Mobile', 'Mobile Number', 'Phone', 'Phone No']],
      ['address1', 'Address1', 'text', ['Address']],
      ['address2', 'Address 2', 'text'],
      ['pinCode', 'PINCode', 'text', ['Pin']],
      ['city', 'City', 'text'],
      ['state', 'State', 'text'],
    ],
  },
  ca_data: {
    label: 'CA Data',
    columns: [
      ['srNo', 'Sr No', 'number', ['S No', 'Serial No']],
      ['regnNo', 'Regn. No.', 'text', ['Reg No', 'Registration No']],
      ['level', 'Level', 'text'],
      ['datePeriod', 'Date Period', 'text'],
      ['monthYear', 'Month-Year', 'text'],
      ...PERSON,
    ],
  },
  download_data: {
    label: 'Download Data',
    columns: [
      ['srNo', 'Sr No', 'number', ['S No', 'Serial No']],
      ['regDate', 'Reg Date', 'date', ['Registration Date', 'Regn Date']],
      ['level', 'Level', 'text'],
      ...PERSON,
    ],
  },
};

const SQL_TYPE: Record<ColumnType, string> = { text: 'TEXT', number: 'INTEGER', date: 'DATE' };
const names = (table: string) => IMPORT_TABLES[table].columns.map(([key]) => `"${key}"`);

export async function ensureImportTables() {
  for (const [table, { columns }] of Object.entries(IMPORT_TABLES)) {
    await sqlQuery(`CREATE TABLE IF NOT EXISTS "${table}" (
      "id" INTEGER NOT NULL AUTO_INCREMENT PRIMARY KEY,
      ${columns.map(([key, , type]) => `"${key}" ${SQL_TYPE[type]} NULL`).join(',\n')},
      "rowHash" CHAR(64) NOT NULL UNIQUE,
      "uploadId" VARCHAR(64) NOT NULL,
      "fileName" VARCHAR(255) NOT NULL,
      "uploadedAt" DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      INDEX ("uploadId")
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  }
}

const TYPES: Record<ColumnType, z.ZodTypeAny> = {
  text: z.string().max(10000).nullable(),
  number: z.number().int().min(-2147483648).max(2147483647).nullable(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => new Date(v + 'T00:00:00Z').toJSON()?.startsWith(v)).nullable(),
};

export const uploadIdSchema = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);

// Rows hold one value per column, in the order of IMPORT_TABLES. A row identical to a stored one is skipped.
export async function addRows(table: string, body: unknown) {
  const { columns } = IMPORT_TABLES[table];
  const { uploadId, fileName, rows } = z.object({
    uploadId: uploadIdSchema,
    fileName: z.string().min(1).transform((v) => v.slice(0, 255)),
    rows: z.array(z.tuple(columns.map(([, , type]) => TYPES[type]) as [z.ZodTypeAny, ...z.ZodTypeAny[]])).min(1).max(1000),
  }).parse(body);
  const values = rows.flatMap((row) => [
    ...row, createHash('sha256').update(JSON.stringify(row)).digest('hex'), uploadId, fileName]);
  const one = `(${Array(columns.length + 3).fill('?').join(', ')})`;
  const result = await getPool().query(
    `INSERT IGNORE INTO "${table}" (${names(table).join(', ')}, "rowHash", "uploadId", "fileName") VALUES ${rows.map(() => one).join(', ')}`,
    values);
  return { added: Number(result.affectedRows), duplicates: rows.length - Number(result.affectedRows) };
}

export async function listRows(table: string, search: string, page: number) {
  const limit = 50;
  const { columns } = IMPORT_TABLES[table];
  const where = search ? `WHERE CONCAT_WS(' ', ${names(table).join(', ')}) LIKE $1` : '';
  const params = search ? ['%' + search.replace(/[\\%_]/g, '\\$&') + '%'] : [];
  const fields = columns.map(([key, , type]) => (type === 'date' ? `CAST("${key}" AS CHAR) AS "${key}"` : `"${key}"`));
  const { rows } = await sqlQuery(
    `SELECT "id", ${fields.join(', ')} FROM "${table}" ${where} ORDER BY "id" DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params);
  const { rows: [{ total }] } = await sqlQuery(`SELECT COUNT(*) AS total FROM "${table}" ${where}`, params);
  return { rows, total: Number(total), page, totalPages: Math.max(1, Math.ceil(Number(total) / limit)) };
}

export async function undoUpload(table: string, uploadId: string) {
  const result = await getPool().query(`DELETE FROM "${table}" WHERE "uploadId" = ?`, [uploadId]);
  return { removed: Number(result.affectedRows) };
}

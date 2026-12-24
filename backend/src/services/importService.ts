import { createHash } from 'crypto';
import { z } from 'zod';
import { getPool, sqlQuery } from '../config/db.js';
import { isPlace, placeChoices } from '../utils/indiaPlaces.js';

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

// Always last: rowHash leaves it out, so uploading a saved row again can set it.
const DO_NOT_SEND: Column = ['doNotSend', 'Do not send', 'text', ['DND', 'Dont send', "Don't send", 'Do not send message']];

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
      DO_NOT_SEND,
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
      DO_NOT_SEND,
    ],
  },
  download_data: {
    label: 'Download Data',
    columns: [
      ['srNo', 'Sr No', 'number', ['S No', 'Serial No']],
      ['regDate', 'Reg Date', 'date', ['Registration Date', 'Regn Date']],
      ['level', 'Level', 'text'],
      ...PERSON,
      DO_NOT_SEND,
    ],
  },
};

// Columns where nearly every row differs: searched by typing instead of picked from a list.
const TYPED = new Set(['studentName', 'name', 'email', 'mobile', 'address1', 'address2', 'pinCode', 'regnNo', 'bookList', 'remark']);
const MAX_CHOICES = 300;

// One filter per column. A choice column lists the values in the table, unless there are too many to pick from.
export async function tableFilterFields(table: string) {
  const { label, columns } = IMPORT_TABLES[table];
  const fields = await Promise.all(columns.map(async ([key, heading, type]) => {
    if (type !== 'text') return { key, label: heading, kind: type, values: [] as string[] };
    if (TYPED.has(key)) return { key, label: heading, kind: 'text' as const, values: [] as string[] };
    const { rows } = await sqlQuery(
      `SELECT DISTINCT TRIM("${key}") AS v FROM "${table}" WHERE NULLIF(TRIM("${key}"), '') IS NOT NULL ORDER BY v LIMIT ${isPlace(key) ? 5000 : MAX_CHOICES + 1}`);
    const places = placeChoices(key, rows.map((r: any) => String(r.v)));
    if (places) return { key, label: heading, kind: 'choice' as const, ...places };
    return rows.length > MAX_CHOICES
      ? { key, label: heading, kind: 'text' as const, values: [] as string[] }
      : { key, label: heading, kind: 'choice' as const, values: rows.map((r: any) => String(r.v)) };
  }));
  return { key: table, label, fields };
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => new Date(v + 'T00:00:00Z').toJSON()?.startsWith(v));
const FILTER_TYPES: Record<ColumnType, z.ZodTypeAny> = {
  text: z.object({ values: z.array(z.string().max(10000)).max(MAX_CHOICES).optional(), text: z.string().max(200).optional() }).strict(),
  number: z.object({ from: z.number().int().optional(), to: z.number().int().optional() }).strict(),
  date: z.object({ from: day.optional(), to: day.optional() }).strict(),
};

export type ColumnFilter = { values?: string[]; text?: string; from?: string | number; to?: string | number };
export type TableFilters = Record<string, Record<string, ColumnFilter>>;

// An unknown table or column is refused: ignoring it would message people the filter should leave out.
export const tableFiltersSchema = z.object(Object.fromEntries(Object.entries(IMPORT_TABLES).map(([table, { columns }]) => [
  table, z.object(Object.fromEntries(columns.map(([key, , type]) => [key, FILTER_TYPES[type].optional()]))).strict().optional(),
]))).strict() as unknown as z.ZodType<TableFilters>;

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
    // Tables made before this column existed.
    await sqlQuery(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "doNotSend" TEXT NULL`);
  }
}

const TYPES: Record<ColumnType, z.ZodTypeAny> = {
  text: z.string().max(10000).nullable(),
  number: z.number().int().min(-2147483648).max(2147483647).nullable(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => new Date(v + 'T00:00:00Z').toJSON()?.startsWith(v)).nullable(),
};

export const uploadIdSchema = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);

// Rows hold one value per column, in the order of IMPORT_TABLES. A row identical to a stored one is skipped,
// but a filled "Do not send" is saved on the stored row. An empty one changes nothing, so a mark is never lost.
export async function addRows(table: string, body: unknown) {
  const { columns } = IMPORT_TABLES[table];
  const { uploadId, fileName, rows } = z.object({
    uploadId: uploadIdSchema,
    fileName: z.string().min(1).transform((v) => v.slice(0, 255)),
    rows: z.array(z.tuple(columns.map(([, , type]) => TYPES[type]) as [z.ZodTypeAny, ...z.ZodTypeAny[]])).min(1).max(1000),
  }).parse(body);
  const hashes = rows.map((row) => createHash('sha256').update(JSON.stringify(row.slice(0, -1))).digest('hex'));
  const values = rows.flatMap((row, n) => [...row, hashes[n], uploadId, fileName]);
  const one = `(${Array(columns.length + 3).fill('?').join(', ')})`;
  const result = await getPool().query(
    `INSERT IGNORE INTO "${table}" (${names(table).join(', ')}, "rowHash", "uploadId", "fileName") VALUES ${rows.map(() => one).join(', ')}`,
    values);
  const marks = new Map<string, string[]>();
  rows.forEach((row, n) => {
    const mark = row[row.length - 1] as string | null;
    if (mark?.trim()) marks.set(mark, [...(marks.get(mark) ?? []), hashes[n]]);
  });
  let updated = 0;
  for (const [mark, list] of marks) {
    const change = await getPool().query(
      `UPDATE "${table}" SET "doNotSend" = ? WHERE "rowHash" IN (${list.map(() => '?').join(', ')}) AND NOT ("doNotSend" <=> ?)`,
      [mark, ...list, mark]);
    updated += Number(change.affectedRows);
  }
  return { added: Number(result.affectedRows), duplicates: rows.length - Number(result.affectedRows), updated };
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

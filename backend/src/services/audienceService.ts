import { randomUUID } from 'crypto';
import * as XLSX from 'xlsx';
import { getPool, getPrisma, sqlQuery } from '../config/db.js';
import type { TableFilters } from './importService.js';
import { isValidEmail, isValidMobile, normalizeEmail, normalizeMobile } from '../utils/validators.js';

// Separates values joined by GROUP_CONCAT; never typed in real data.
const SEP = '\u001f';

export type AudienceSourceKey =
  | 'all_students'
  | 'registered_student'
  | 'enrolled_student'
  | 'job_candidates'
  | 'new_inquiries'
  | 'existing_customers'
  | 'custom_audience'
  | 'order_list'
  | 'ca_data'
  | 'download_data'
  | 'excel_upload';

export interface AudienceFilterCriteria {
  date?: string;
  amount?: string;
  customMessage?: string;
  templateValues?: Record<string, string>;
  templateValuesByMobile?: Record<string, Record<string, string>>;
  audienceSources?: AudienceSourceKey[];
  // The file uploaded for this campaign. Without it the excel_upload list is empty.
  excelUploadId?: string;
  // Filters on the columns of the imported tables: table, then column.
  tableFilters?: TableFilters;
  course?: string;
  enrollment?: string;
  orderDate?: string;
  startDate?: string;
  endDate?: string;
  lectureBooking?: string;
  studentName?: string;
  mobile?: string;
  city?: string;
  cities?: string[];
  attempt?: string;
  search?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface AudienceRecord {
  contactKey: string;
  studentId: string | null;
  registrationId: string | null;
  studentName: string;
  email: string | null;
  mobile: string | null;
  course: string | null;
  enrollmentStatus: string;
  orderId: string | null;
  orderDate: string | null;
  lectureBooking: string;
  city: string | null;
  attempt: string | null;
  sources: string[];
  whatsappConsent: boolean;
  emailConsent: boolean;
  whatsappOptOut: boolean;
  emailOptOut: boolean;
  doNotSend: boolean;
  hasValidMobile: boolean;
  hasValidEmail: boolean;
  // Other names and cities saved with the same number.
  otherNames: string[];
  otherCities: string[];
  // The stored rows this person comes from, as table:id. Filled only for deleting.
  refs?: string[];
}

const SOURCE_LABELS: Record<AudienceSourceKey, string> = {
  all_students: 'All Students',
  registered_student: 'Registered Students',
  enrolled_student: 'Enrolled Students',
  job_candidates: 'Job Candidates',
  new_inquiries: 'New Inquiries',
  existing_customers: 'Existing Customers',
  custom_audience: 'Custom Audience',
  order_list: 'Order List',
  ca_data: 'CA Data',
  download_data: 'Download Data',
  excel_upload: 'Uploaded Excel',
};
export const AUDIENCE_SOURCE_KEYS = Object.keys(SOURCE_LABELS) as [AudienceSourceKey, ...AudienceSourceKey[]];

// Tables filled on the Import Excel page. Order List people are students, so they are part of All Students;
// the others are only used when chosen.
const IMPORTS = [
  { key: 'order_list', name: 'studentName', course: 'course', date: 'orderDate', inAll: true },
  { key: 'ca_data', name: 'name', course: 'level', date: null, inAll: false },
  { key: 'download_data', name: 'name', course: 'level', date: null, inAll: false },
  { key: 'excel_upload', name: 'name', course: 'course', date: null, inAll: false },
] as const;

// Same rules as normalizeMobile and normalizeEmail, in SQL.
const digits = `REGEXP_REPLACE(COALESCE(i.mobile, ''), '[^0-9]', '')`;
export const IMPORT_MOBILE = `CASE
  WHEN CHAR_LENGTH(${digits}) = 10 THEN '91' || ${digits}
  WHEN CHAR_LENGTH(${digits}) = 11 AND ${digits} LIKE '0%' THEN '91' || SUBSTRING(${digits}, 2)
  WHEN CHAR_LENGTH(${digits}) BETWEEN 10 AND 15 THEN ${digits}
  ELSE '' END`;
const IMPORT_EMAIL = `LOWER(TRIM(COALESCE(i.email, '')))`;

// Anyone marked "Do not send" in an imported table gets no campaign, whichever list they are chosen from.
// Any text counts as a mark except an empty cell or a plain "no".
export async function doNotSendCheck() {
  const { rows } = await sqlQuery(IMPORTS.map((t) => `SELECT ${IMPORT_MOBILE} AS mobile, ${IMPORT_EMAIL} AS email FROM ${t.key} i
    WHERE LOWER(TRIM(COALESCE(i."doNotSend", ''))) NOT IN ('', 'no', 'n', 'false', '0', '-', 'na', 'n/a')`).join(' UNION '));
  const mobiles = new Set(rows.map((r: any) => r.mobile).filter(Boolean));
  const emails = new Set(rows.map((r: any) => r.email).filter(Boolean));
  return (person: { mobile?: string | null; email?: string | null }) =>
    mobiles.has(normalizeMobile(person.mobile)) || emails.has(normalizeEmail(person.email));
}

// Audience Management shows every uploaded file together; a campaign always names its own file.
export const ALL_UPLOADS = 'all-uploads';

const isDay = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

// First and last day of the order date filter, as YYYY-MM-DD in Indian time.
function orderDays(orderDate?: string, startDate?: string, endDate?: string): { from?: string; to?: string } {
  const today = new Date(Date.now() + 330 * 60000);
  const back = (days: number, months = 0) => {
    const d = new Date(today);
    d.setUTCMonth(d.getUTCMonth() - months);
    d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
  };
  const to = back(0);
  switch (orderDate) {
    case 'Today': return { from: to, to };
    case 'Last 7 Days': return { from: back(6), to };
    case 'Last 30 Days': return { from: back(29), to };
    case 'Last 3 Months': return { from: back(0, 3), to };
    case 'Custom Date Range': {
      const from = isDay(startDate) ? startDate : undefined;
      const until = isDay(endDate) ? endDate : undefined;
      return from && until && from > until ? { from: until, to: from } : { from, to: until };
    }
    default: return {};
  }
}

function normalizeSources(input?: AudienceSourceKey[]): AudienceSourceKey[] {
  if (!input || input.length === 0) return ['all_students'];
  const valid = new Set<AudienceSourceKey>(AUDIENCE_SOURCE_KEYS);
  const filtered = input.filter((s) => valid.has(s));
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ['all_students'];
}

// The conditions for one imported table. One row has to match all of them.
function tableWhere(table: string, filters: TableFilters | undefined, uploadId: string | undefined, params: unknown[]): string {
  const add = (value: unknown) => `$${params.push(value)}`;
  const tests: string[] = table === 'excel_upload' && uploadId !== ALL_UPLOADS ? [`i."uploadId" = ${add(uploadId ?? '')}`] : [];
  for (const [column, f] of Object.entries(filters?.[table] ?? {})) {
    if (!f) continue;
    const field = `i."${column}"`;
    const values = (f.values ?? []).map((v) => v.trim()).filter(Boolean);
    if (values.length) tests.push(`TRIM(${field}) IN (${values.map(add).join(', ')})`);
    const text = f.text?.trim();
    if (text) {
      const typed = [`${field} LIKE ${add(like(text))}`];
      // 0 or +91 in front, spaces and dashes make no difference.
      const number = column === 'mobile' ? text.replace(/\D/g, '').replace(/^0+/, '') : '';
      if (number) typed.push(`${IMPORT_MOBILE} LIKE ${add(like(number))}`);
      tests.push(`(${typed.join(' OR ')})`);
    }
    if (f.from !== undefined && f.from !== '') tests.push(`${field} >= ${add(f.from)}`);
    if (f.to !== undefined && f.to !== '') tests.push(`${field} <= ${add(f.to)}`);
  }
  return tests.length ? `WHERE ${tests.join(' AND ')}` : '';
}

function buildAudienceCteSql(sources: AudienceSourceKey[], tableFilters: TableFilters | undefined, uploadId: string | undefined, params: unknown[]) {
  const includeAll = sources.includes('all_students');
  const includeRegistered = includeAll || sources.includes('registered_student');
  const includeEnrolled = includeAll || sources.includes('enrolled_student');
  const includeCustomers = includeAll || sources.includes('existing_customers');
  const includeJobCandidates = includeAll || sources.includes('job_candidates');
  const includeInquiries = includeAll || sources.includes('new_inquiries');
  const includeCustom = includeAll || sources.includes('custom_audience');
  // Everyone in Order List has bought something: they are enrolled and existing customers.
  const includeOrders = includeAll || sources.includes('enrolled_student') || sources.includes('existing_customers');

  const unionParts: string[] = [];

  if (includeRegistered || includeEnrolled || includeCustomers) {
    const studentFilters: string[] = [];
    if (!includeAll) {
      const ors: string[] = [];
      if (includeRegistered) ors.push(`s."sourceCategory" = 'registered_student'`);
      if (includeEnrolled)
        ors.push(`s."enrollmentStatus" = 'Enrolled' OR s."sourceCategory" = 'enrolled_student'`);
      if (includeCustomers) ors.push(`s."isCustomer" = true OR EXISTS (SELECT 1 FROM orders x WHERE x."studentId" = s.id)`);
      if (ors.length > 0) studentFilters.push(`(${ors.join(' OR ')})`);
    }

    unionParts.push(`
      SELECT
        'student:' || s.id AS dedupe_key,
        s.id AS student_id,
        s."registrationId" AS registration_id,
        s."fullName" AS student_name,
        s.email AS email,
        s."emailNormalized" AS email_normalized,
        s.mobile AS mobile,
        s."mobileNormalized" AS mobile_normalized,
        c.name AS course,
        COALESCE((SELECT x."status" FROM enrollments x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1), s."enrollmentStatus", 'Pending') AS enrollment_status,
        (SELECT x."orderNumber" FROM orders x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1) AS order_id,
        (SELECT x."createdAt" FROM orders x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1) AS order_date,
        COALESCE((SELECT x."bookingStatus" FROM lecture_bookings x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1), 'Not Booked') AS lecture_booking,
        s.city AS city,
        COALESCE((SELECT x."attemptLabel" FROM student_attempts x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1), s.attempt, '1st Attempt') AS attempt,
        CASE
          WHEN s."enrollmentStatus" = 'Enrolled' THEN 'Enrolled Students'
          ELSE 'Registered Students'
        END AS source_label,
        1 AS priority,
        s."createdAt" AS record_created_at,
        'students:' || s.id AS ref
      FROM students s
      LEFT JOIN courses c ON c.id = s."courseId"
      ${studentFilters.length > 0 ? `WHERE ${studentFilters.join(' AND ')}` : ''}
    `);
  }

  if (includeJobCandidates) {
    unionParts.push(`
      SELECT
        COALESCE(
          CASE WHEN jc."studentId" IS NOT NULL THEN 'student:' || jc."studentId" END,
          CASE WHEN NULLIF(jc."mobileNormalized", '') IS NOT NULL THEN 'mob:' || jc."mobileNormalized" END,
          CASE WHEN NULLIF(jc."emailNormalized", '') IS NOT NULL THEN 'eml:' || jc."emailNormalized" END,
          'candidate:' || jc.id
        ) AS dedupe_key,
        jc."studentId" AS student_id,
        s."registrationId" AS registration_id,
        COALESCE(s."fullName", jc."fullName") AS student_name,
        COALESCE(s.email, jc.email) AS email,
        COALESCE(s."emailNormalized", jc."emailNormalized") AS email_normalized,
        COALESCE(s.mobile, jc.mobile) AS mobile,
        COALESCE(s."mobileNormalized", jc."mobileNormalized") AS mobile_normalized,
        COALESCE(c.name, jc."courseName") AS course,
        COALESCE(s."enrollmentStatus", 'Not Enrolled') AS enrollment_status,
        (SELECT x."orderNumber" FROM orders x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1) AS order_id,
        (SELECT x."createdAt" FROM orders x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1) AS order_date,
        COALESCE((SELECT x."bookingStatus" FROM lecture_bookings x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1), 'Not Booked') AS lecture_booking,
        COALESCE(s.city, jc.city) AS city,
        COALESCE(s.attempt, jc.attempt, '1st Attempt') AS attempt,
        'Job Candidates' AS source_label,
        2 AS priority,
        jc."createdAt" AS record_created_at,
        'job_candidates:' || jc.id AS ref
      FROM job_candidates jc
      LEFT JOIN students s ON s.id = jc."studentId"
        OR (jc."studentId" IS NULL AND NULLIF(jc."mobileNormalized", '') IS NOT NULL AND s."mobileNormalized" = jc."mobileNormalized")
        OR (jc."studentId" IS NULL AND NULLIF(jc."emailNormalized", '') IS NOT NULL AND s."emailNormalized" = jc."emailNormalized")
      LEFT JOIN courses c ON c.id = s."courseId"
    `);
  }

  if (includeInquiries) {
    unionParts.push(`
      SELECT
        COALESCE(
          CASE WHEN inq."studentId" IS NOT NULL THEN 'student:' || inq."studentId" END,
          CASE WHEN NULLIF(inq."mobileNormalized", '') IS NOT NULL THEN 'mob:' || inq."mobileNormalized" END,
          CASE WHEN NULLIF(inq."emailNormalized", '') IS NOT NULL THEN 'eml:' || inq."emailNormalized" END,
          'inquiry:' || inq.id
        ) AS dedupe_key,
        inq."studentId" AS student_id,
        s."registrationId" AS registration_id,
        COALESCE(s."fullName", inq."fullName") AS student_name,
        COALESCE(s.email, inq.email) AS email,
        COALESCE(s."emailNormalized", inq."emailNormalized") AS email_normalized,
        COALESCE(s.mobile, inq.mobile) AS mobile,
        COALESCE(s."mobileNormalized", inq."mobileNormalized") AS mobile_normalized,
        COALESCE(c.name, inq."courseInterest") AS course,
        COALESCE(s."enrollmentStatus", 'Not Enrolled') AS enrollment_status,
        (SELECT x."orderNumber" FROM orders x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1) AS order_id,
        (SELECT x."createdAt" FROM orders x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1) AS order_date,
        COALESCE((SELECT x."bookingStatus" FROM lecture_bookings x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1), 'Not Booked') AS lecture_booking,
        COALESCE(s.city, inq.city) AS city,
        COALESCE(s.attempt, inq.attempt, '1st Attempt') AS attempt,
        'New Inquiries' AS source_label,
        3 AS priority,
        inq."createdAt" AS record_created_at,
        'inquiries:' || inq.id AS ref
      FROM inquiries inq
      LEFT JOIN students s ON s.id = inq."studentId"
        OR (inq."studentId" IS NULL AND NULLIF(inq."mobileNormalized", '') IS NOT NULL AND s."mobileNormalized" = inq."mobileNormalized")
        OR (inq."studentId" IS NULL AND NULLIF(inq."emailNormalized", '') IS NOT NULL AND s."emailNormalized" = inq."emailNormalized")
      LEFT JOIN courses c ON c.id = s."courseId"
    `);
  }

  if (includeCustom) {
    unionParts.push(`
      SELECT
        COALESCE(
          CASE WHEN ca."studentId" IS NOT NULL THEN 'student:' || ca."studentId" END,
          CASE WHEN NULLIF(ca."mobileNormalized", '') IS NOT NULL THEN 'mob:' || ca."mobileNormalized" END,
          CASE WHEN NULLIF(ca."emailNormalized", '') IS NOT NULL THEN 'eml:' || ca."emailNormalized" END,
          'custom:' || ca.id
        ) AS dedupe_key,
        ca."studentId" AS student_id,
        s."registrationId" AS registration_id,
        COALESCE(s."fullName", ca."fullName") AS student_name,
        COALESCE(s.email, ca.email) AS email,
        COALESCE(s."emailNormalized", ca."emailNormalized") AS email_normalized,
        COALESCE(s.mobile, ca.mobile) AS mobile,
        COALESCE(s."mobileNormalized", ca."mobileNormalized") AS mobile_normalized,
        COALESCE(c.name, ca."courseName") AS course,
        COALESCE(s."enrollmentStatus", 'Not Enrolled') AS enrollment_status,
        (SELECT x."orderNumber" FROM orders x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1) AS order_id,
        (SELECT x."createdAt" FROM orders x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1) AS order_date,
        COALESCE((SELECT x."bookingStatus" FROM lecture_bookings x WHERE x."studentId" = s.id ORDER BY x."createdAt" DESC LIMIT 1), 'Not Booked') AS lecture_booking,
        COALESCE(s.city, ca.city) AS city,
        COALESCE(s.attempt, ca.attempt, '1st Attempt') AS attempt,
        'Custom Audience' AS source_label,
        4 AS priority,
        ca."createdAt" AS record_created_at,
        'custom_audience_contacts:' || ca.id AS ref
      FROM custom_audience_contacts ca
      LEFT JOIN students s ON s.id = ca."studentId"
        OR (ca."studentId" IS NULL AND NULLIF(ca."mobileNormalized", '') IS NOT NULL AND s."mobileNormalized" = ca."mobileNormalized")
        OR (ca."studentId" IS NULL AND NULLIF(ca."emailNormalized", '') IS NOT NULL AND s."emailNormalized" = ca."emailNormalized")
      LEFT JOIN courses c ON c.id = s."courseId"
    `);
  }

  IMPORTS.forEach((t, n) => {
    if (!sources.includes(t.key) && !(includeOrders && t.inAll)) return;
    unionParts.push(`
      SELECT
        '${t.key}:' || p.id AS dedupe_key,
        COALESCE(
          (SELECT s.id FROM students s WHERE p.mobile_normalized <> '' AND s."mobileNormalized" = p.mobile_normalized LIMIT 1),
          (SELECT s.id FROM students s WHERE p.email_normalized <> '' AND s."emailNormalized" = p.email_normalized LIMIT 1)
        ) AS student_id,
        NULL AS registration_id,
        p.student_name,
        p.email,
        p.email_normalized,
        p.mobile,
        p.mobile_normalized,
        p.course,
        '${t.key === 'order_list' ? 'Enrolled' : 'Not Enrolled'}' AS enrollment_status,
        NULL AS order_id,
        p.order_date,
        p.lecture_booking,
        p.city,
        NULL AS attempt,
        '${SOURCE_LABELS[t.key]}' AS source_label,
        ${5 + n} AS priority,
        p."uploadedAt" AS record_created_at,
        '${t.key}:' || p.id AS ref
      FROM (
        SELECT i.id, i."uploadedAt", i.email, i.mobile, i.city,
          COALESCE(NULLIF(TRIM(i."${t.name}"), ''), 'Student') AS student_name,
          i."${t.course}" AS course,
          ${t.date ? `CAST(i."${t.date}" AS DATETIME(3))` : 'NULL'} AS order_date,
          ${t.key === 'order_list' ? `CASE WHEN i."orderFor" LIKE '%lecture%' THEN 'Booked' ELSE 'Not Booked' END` : `'Not Booked'`} AS lecture_booking,
          ${IMPORT_MOBILE} AS mobile_normalized,
          ${IMPORT_EMAIL} AS email_normalized
        FROM ${t.key} i
        ${tableWhere(t.key, tableFilters, uploadId, params)}
      ) p
    `);
  });

  return unionParts.join('\nUNION ALL\n');
}

const like = (v: string) => '%' + v.replace(/[\\%_]/g, '\\$&') + '%';

function buildWhereClause(criteria: AudienceFilterCriteria, params: unknown[]) {
  const conditions: string[] = [];

  const pushParam = (val: unknown) => {
    params.push(val);
    return `$${params.length}`;
  };

  // Filter 1: Course
  if (criteria.course && criteria.course !== 'All Courses') {
    const p = pushParam(criteria.course.trim().toLowerCase());
    // Someone with several orders is found under each course they ordered.
    conditions.push(`(LOWER(TRIM(COALESCE(d.course, ''))) = ${p} OR INSTR(d.import_courses, '${SEP}' || ${p} || '${SEP}') > 0)`);
  }

  // Filter 2: Enrollment Status
  if (criteria.enrollment && criteria.enrollment !== 'All') {
    const p = pushParam(criteria.enrollment.trim().toLowerCase());
    conditions.push(`LOWER(TRIM(COALESCE(d.enrollment_status, ''))) = ${p}`);
  }

  // Filter 3: Order Date. Worked out per order, so any order in the range counts, not only the newest.
  const { from, to } = orderDays(criteria.orderDate, criteria.startDate, criteria.endDate);
  if (from || to) conditions.push('d.date_match = 1');

  // Filter 4: Lecture Booking
  if (criteria.lectureBooking && criteria.lectureBooking !== 'All') {
    const p = pushParam(criteria.lectureBooking.trim().toLowerCase());
    conditions.push(`LOWER(TRIM(COALESCE(d.lecture_booking, 'Not Booked'))) = ${p}`);
  }

  // Filter 5: Student Name (partial, case-insensitive)
  if (criteria.studentName && criteria.studentName.trim()) {
    const p = pushParam(like(criteria.studentName.trim()));
    conditions.push(`d.all_names LIKE ${p}`);
  }

  // Filter 6: Mobile Number (complete or partial)
  if (criteria.mobile && criteria.mobile.trim()) {
    const raw = criteria.mobile.trim();
    const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
    const pRaw = pushParam(like(raw));
    if (digits) {
      const pDigits = pushParam(like(digits));
      conditions.push(
        `(COALESCE(d.all_mobiles, '') LIKE ${pRaw} OR COALESCE(d.all_mobiles, '') LIKE ${pDigits})`
      );
    } else {
      conditions.push(`COALESCE(d.all_mobiles, '') LIKE ${pRaw}`);
    }
  }

  // Filter 7: City (single partial or multi-select cities)
  // Ticked cities match exactly, typed ones partly; a person in any of them is found.
  const cityTests = [
    ...(criteria.cities || []).map((c) => c.trim()).filter(Boolean).map((c) => `INSTR(d.all_cities, '${SEP}' || ${pushParam(c)} || '${SEP}') > 0`),
    ...(criteria.city || '').split(',').map((c) => c.trim()).filter(Boolean).map((c) => `d.all_cities LIKE ${pushParam(like(c))}`),
  ];
  if (cityTests.length) conditions.push(`(${cityTests.join(' OR ')})`);

  // Filter 8: Attempt
  if (criteria.attempt && criteria.attempt !== 'All Attempts') {
    const p = pushParam(criteria.attempt.trim().toLowerCase());
    conditions.push(`LOWER(TRIM(COALESCE(d.attempt, ''))) = ${p}`);
  }

  // Quick Search across fields
  if (criteria.search && criteria.search.trim()) {
    const p = pushParam(like(criteria.search.trim()));
    conditions.push(`(
      d.all_names LIKE ${p}
      OR COALESCE(d.all_emails, '') LIKE ${p}
      OR COALESCE(d.all_mobiles, '') LIKE ${p}
      OR COALESCE(d.registration_id, '') LIKE ${p}
      OR COALESCE(d.all_cities, '') LIKE ${p}
      OR COALESCE(d.course, '') LIKE ${p}
      OR COALESCE(d.import_courses, '') LIKE ${p}
    )`);
  }

  return {
    whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
  };
}

function resolveSortSql(sortBy?: string, sortOrder?: 'asc' | 'desc'): string {
  const dir = sortOrder === 'asc' ? 'ASC' : 'DESC';
  const map: Record<string, string> = {
    studentName: `d.student_name ${dir}`,
    mobile: `COALESCE(d.mobile, '') ${dir}`,
    email: `COALESCE(d.email, '') ${dir}`,
    course: `COALESCE(d.course, '') ${dir}`,
    enrollmentStatus: `COALESCE(d.enrollment_status, '') ${dir}`,
    orderDate: `d.order_date IS NULL, d.order_date ${dir}`,
    lectureBooking: `COALESCE(d.lecture_booking, '') ${dir}`,
    city: `COALESCE(d.city, '') ${dir}`,
    attempt: `COALESCE(d.attempt, '') ${dir}`,
    createdAt: `d.record_created_at ${dir}`,
  };
  return map[sortBy || 'createdAt'] || `d.record_created_at DESC`;
}

const others = (all: string | null, shown: string | null) =>
  String(all ?? '').split(SEP).map((v) => v.trim()).filter((v) => v && v.toLowerCase() !== String(shown ?? '').trim().toLowerCase());

function mapRowToRecord(row: any, marked: Awaited<ReturnType<typeof doNotSendCheck>>): AudienceRecord {
  const mobile = row.mobile || null;
  const email = row.email || null;
  const doNotSend = marked({ mobile, email });
  return {
    contactKey: row.contact_key,
    studentId: row.student_id || null,
    registrationId: row.registration_id || null,
    studentName: row.student_name,
    email,
    mobile,
    course: row.course || null,
    enrollmentStatus: row.enrollment_status || 'Pending',
    orderId: row.order_id || null,
    orderDate: row.order_date ? new Date(row.order_date).toISOString() : null,
    lectureBooking: row.lecture_booking || 'Not Booked',
    city: row.city || null,
    attempt: row.attempt || null,
    sources: row.sources ? String(row.sources).split(SEP) : [],
    whatsappConsent: Boolean(row.whatsapp_consent),
    emailConsent: Boolean(row.email_consent ?? true),
    whatsappOptOut: doNotSend || Boolean(row.whatsapp_opt_out),
    emailOptOut: doNotSend || Boolean(row.email_opt_out),
    doNotSend,
    hasValidMobile: isValidMobile(mobile),
    hasValidEmail: isValidEmail(email),
    otherNames: others(row.all_names, row.student_name),
    otherCities: others(row.all_cities, row.city),
    ...(row.refs ? { refs: String(row.refs).split(',') } : {}),
  };
}

export async function queryFilteredAudience(
  criteria: AudienceFilterCriteria,
  options?: { fetchAll?: boolean; withRefs?: boolean }
) {
  const sources = normalizeSources(criteria.audienceSources);
  const params: unknown[] = [];
  const unionSql = buildAudienceCteSql(sources, criteria.tableFilters, criteria.excelUploadId, params);

  if (!unionSql) {
    return {
      items: [] as AudienceRecord[],
      total: 0,
      page: 1,
      limit: 50,
      totalPages: 0,
    };
  }

  const { whereSql } = buildWhereClause(criteria, params);
  const marked = await doNotSendCheck();
  const orderSql = resolveSortSql(criteria.sortBy, criteria.sortOrder);

  const page = Math.max(1, Number(criteria.page || 1));
  const limit = Math.max(1, Math.min(200, Number(criteria.limit || 50)));
  const offset = (page - 1) * limit;

  const { from, to } = orderDays(criteria.orderDate, criteria.startDate, criteria.endDate);
  // Imported dates are plain days; the app's own orders are stored in UTC.
  const day = `DATE(CASE WHEN r.priority >= 5 THEN r.order_date ELSE r.order_date + INTERVAL 330 MINUTE END)`;

  const cteSql = `
    WITH raw_audience AS (
      ${unionSql}
    ),
    deduped AS (
      SELECT
        COALESCE(
          CASE WHEN r.student_id IS NOT NULL THEN 'student:' || r.student_id END,
          CASE WHEN NULLIF(r.mobile_normalized, '') IS NOT NULL THEN 'mob:' || r.mobile_normalized END,
          CASE WHEN NULLIF(r.email_normalized, '') IS NOT NULL THEN 'eml:' || r.email_normalized END,
          r.dedupe_key
        ) AS canonical_key,
        SUBSTRING_INDEX(GROUP_CONCAT(r.student_id ORDER BY r.priority ASC, r.record_created_at DESC SEPARATOR '${SEP}'), '${SEP}', 1) AS student_id,
        SUBSTRING_INDEX(GROUP_CONCAT(r.registration_id ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS registration_id,
        SUBSTRING_INDEX(GROUP_CONCAT(r.student_name ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS student_name,
        SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(r.email, '') ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS email,
        SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(r.email_normalized, '') ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS email_normalized,
        SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(r.mobile, '') ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS mobile,
        SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(r.mobile_normalized, '') ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS mobile_normalized,
        SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(r.course, '') ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS course,
        SUBSTRING_INDEX(GROUP_CONCAT(r.enrollment_status ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS enrollment_status,
        SUBSTRING_INDEX(GROUP_CONCAT(r.order_id ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS order_id,
        MAX(r.order_date) AS order_date,
        CASE WHEN SUM(r.lecture_booking = 'Booked') > 0 THEN 'Booked'
          ELSE SUBSTRING_INDEX(GROUP_CONCAT(r.lecture_booking ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) END AS lecture_booking,
        -- One number can have several names, cities or orders; the filters look at all of them.
        GROUP_CONCAT(DISTINCT r.student_name SEPARATOR '${SEP}') AS all_names,
        GROUP_CONCAT(DISTINCT r.email SEPARATOR '${SEP}') AS all_emails,
        CONCAT_WS('${SEP}', GROUP_CONCAT(DISTINCT r.mobile SEPARATOR '${SEP}'), GROUP_CONCAT(DISTINCT r.mobile_normalized SEPARATOR '${SEP}')) AS all_mobiles,
        '${SEP}' || GROUP_CONCAT(DISTINCT TRIM(r.city) SEPARATOR '${SEP}') || '${SEP}' AS all_cities,
        ${from || to ? `MAX(${[from && `${day} >= '${from}'`, to && `${day} <= '${to}'`].filter(Boolean).join(' AND ')})` : 'NULL'} AS date_match,
        SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(r.city, '') ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS city,
        SUBSTRING_INDEX(GROUP_CONCAT(NULLIF(r.attempt, '') ORDER BY r.priority ASC SEPARATOR '${SEP}'), '${SEP}', 1) AS attempt,
        '${SEP}' || GROUP_CONCAT(DISTINCT CASE WHEN r.priority >= 5 THEN LOWER(TRIM(r.course)) END SEPARATOR '${SEP}') || '${SEP}' AS import_courses,
        GROUP_CONCAT(DISTINCT r.source_label ORDER BY r.source_label SEPARATOR '${SEP}') AS sources,
        MAX(r.record_created_at) AS record_created_at,
        MIN(r.ref) AS first_ref
        ${options?.withRefs ? ', GROUP_CONCAT(DISTINCT r.ref) AS refs' : ''}
      FROM raw_audience r
      GROUP BY 1
    ),
    enriched AS (
      SELECT
        d.canonical_key AS contact_key,
        d.*,
        -- Consent has to hold in both places it can be saved, as it does when sending; an opt-out in either one counts.
        COALESCE(rp."whatsappConsent", rs."whatsappConsent", false) AND COALESCE(rs."whatsappConsent", true) AS whatsapp_consent,
        COALESCE(rp."emailConsent", true) AND COALESCE(rs."emailConsent", true) AS email_consent,
        COALESCE(rp."whatsappOptOut", false) OR COALESCE(rs."whatsappOptOut", false) AS whatsapp_opt_out,
        COALESCE(rp."emailOptOut", false) OR COALESCE(rs."emailOptOut", false) AS email_opt_out
      FROM deduped d
      -- Two joins, not one with OR: each uses its index, so large lists stay fast.
      LEFT JOIN recipient_preferences rp ON rp."contactKey" = d.canonical_key
      LEFT JOIN recipient_preferences rs ON rs."studentId" = d.student_id
    )
  `;

  // Re-alias enriched as `d` for whereSql / orderSql compatibility
  const baseQuery = `
    ${cteSql}
    SELECT d.*, COUNT(*) OVER() AS full_count
    FROM enriched d
    ${whereSql}
    -- One upload shares one time, so a fixed second order keeps people from moving between pages.
    ORDER BY ${orderSql}, LENGTH(d.first_ref), d.first_ref
  `;

  if (options?.fetchAll) {
    const res = await sqlQuery(baseQuery, params);
    const items = res.rows.map((r) => mapRowToRecord(r, marked));
    return {
      items,
      total: items.length,
      page: 1,
      limit: items.length || 50,
      totalPages: items.length > 0 ? 1 : 0,
    };
  }

  const pagedParams = [...params, limit, offset];
  const limitParam = `$${params.length + 1}`;
  const offsetParam = `$${params.length + 2}`;

  const res = await sqlQuery(`${baseQuery} LIMIT ${limitParam} OFFSET ${offsetParam}`, pagedParams);
  const total = res.rows.length > 0 ? Number(res.rows[0].full_count) : 0;
  const items = res.rows.map((r) => mapRowToRecord(r, marked));

  // If offset > 0 and page is empty (e.g. out-of-range page), fetch exact count
  let resolvedTotal = total;
  if (res.rows.length === 0 && offset > 0) {
    const countRes = await sqlQuery(
      `${cteSql} SELECT COUNT(*) AS cnt FROM enriched d ${whereSql}`,
      params
    );
    resolvedTotal = Number(countRes.rows[0]?.cnt || 0);
  }

  return {
    items,
    total: resolvedTotal,
    page,
    limit,
    totalPages: resolvedTotal === 0 ? 0 : Math.ceil(resolvedTotal / limit),
  };
}

export async function getAudienceFilterMetadata() {
  const prisma = getPrisma();

  // People, not rows: one person can have several orders.
  const people = (table: string) => `(SELECT COUNT(DISTINCT COALESCE(NULLIF(${IMPORT_MOBILE}, ''), NULLIF(${IMPORT_EMAIL}, ''), i.id)) FROM ${table} i)`;
  const [attempts, courses, importCourses, citiesRes, sourceCountsRes] = await Promise.all([
    sqlQuery(`SELECT attempt FROM students UNION SELECT attempt FROM job_candidates UNION SELECT attempt FROM inquiries
      UNION SELECT attempt FROM custom_audience_contacts UNION SELECT "attemptLabel" FROM student_attempts`),
    prisma.course.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
    sqlQuery(IMPORTS.map((t) => `SELECT DISTINCT TRIM("${t.course}") AS name FROM ${t.key} WHERE NULLIF(TRIM("${t.course}"), '') IS NOT NULL`).join(' UNION ')),
    sqlQuery(`
      SELECT DISTINCT TRIM(city) AS city FROM (
        SELECT city FROM students WHERE NULLIF(TRIM(city), '') IS NOT NULL
        UNION
        SELECT city FROM job_candidates WHERE NULLIF(TRIM(city), '') IS NOT NULL
        UNION
        SELECT city FROM inquiries WHERE NULLIF(TRIM(city), '') IS NOT NULL
        UNION
        SELECT city FROM custom_audience_contacts WHERE NULLIF(TRIM(city), '') IS NOT NULL
        ${IMPORTS.map((t) => `UNION SELECT city FROM ${t.key} WHERE NULLIF(TRIM(city), '') IS NOT NULL`).join('\n        ')}
      ) t ORDER BY city ASC
    `),
    sqlQuery(`
      SELECT
        (SELECT COUNT(*) FROM students) + ${people('order_list')} AS all_students,
        (SELECT COUNT(*) FROM students WHERE "sourceCategory" = 'registered_student') AS registered_student,
        (SELECT COUNT(*) FROM students WHERE "enrollmentStatus" = 'Enrolled') + ${people('order_list')} AS enrolled_student,
        (SELECT COUNT(*) FROM job_candidates) AS job_candidates,
        (SELECT COUNT(*) FROM inquiries) AS new_inquiries,
        (SELECT COUNT(*) FROM students WHERE "isCustomer" = true) + ${people('order_list')} AS existing_customers,
        (SELECT COUNT(*) FROM custom_audience_contacts) AS custom_audience,
        ${IMPORTS.map((t) => `${people(t.key)} AS ${t.key}`).join(',\n        ')}
    `),
  ]);

  const countsRow = sourceCountsRes.rows[0] || {};
  const audienceSources = (Object.keys(SOURCE_LABELS) as AudienceSourceKey[]).map((key) => ({
    key,
    label: SOURCE_LABELS[key],
    count: Number(countsRow[key] || 0),
  }));

  return {
    courses: [...new Map([...courses, ...importCourses.rows].map((c: any) => [c.name.toLowerCase(), c.name])).values()].sort((a, b) => a.localeCompare(b)),
    cities: citiesRes.rows.map((r: any) => r.city),
    hasAttempts: attempts.rows.some((r: any) => r.attempt),
    enrollmentOptions: ['All', 'Enrolled', 'Not Enrolled', 'Pending'],
    orderDateOptions: [
      'All Dates',
      'Today',
      'Last 7 Days',
      'Last 30 Days',
      'Last 3 Months',
      'Custom Date Range',
    ],
    lectureBookingOptions: ['All', 'Booked', 'Not Booked'],
    attemptOptions: [
      'All Attempts',
      '1st Attempt',
      '2nd Attempt',
      '3rd Attempt',
      '4th Attempt',
      'Multiple Attempts',
    ],
    audienceSources,
  };
}

export async function resolveSelectedRecipients(
  criteria: AudienceFilterCriteria,
  selectionMode: 'all_filtered' | 'manual',
  selectedContactKeys?: string[],
  excludedContactKeys?: string[],
  withRefs = false
): Promise<AudienceRecord[]> {
  // People ticked by hand stay chosen after the filters change, so only the lists matter for them.
  const { items } = await queryFilteredAudience(
    selectionMode === 'manual' ? { audienceSources: criteria.audienceSources, excelUploadId: criteria.excelUploadId } : criteria, { fetchAll: true, withRefs });

  if (selectionMode === 'manual') {
    const allowSet = new Set(selectedContactKeys || []);
    return items.filter((item) => allowSet.has(item.contactKey));
  }

  const excludeSet = new Set(excludedContactKeys || []);
  return items.filter((item) => !excludeSet.has(item.contactKey));
}

export async function exportAudienceExcel(
  criteria: AudienceFilterCriteria,
  selectionMode: 'all_filtered' | 'manual' = 'all_filtered',
  selectedContactKeys?: string[],
  excludedContactKeys?: string[]
): Promise<Buffer> {
  const records = await resolveSelectedRecipients(
    criteria,
    selectionMode,
    selectedContactKeys,
    excludedContactKeys
  );

  const rows = records.map((r) => ({
    'Registration ID': r.registrationId || '-',
    'Student Name': r.studentName,
    Mobile: r.mobile || '',
    Email: r.email || '',
    Course: r.course || '',
    Enrollment: r.enrollmentStatus,
    'Order ID': r.orderId || '',
    'Order Date': r.orderDate ? new Date(r.orderDate).toLocaleDateString('en-IN') : '',
    'Lecture Booking': r.lectureBooking,
    City: r.city || '',
    Attempt: r.attempt || '',
    Sources: r.sources.join(', '),
  }));

  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, sheet, 'Filtered Audience');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

const DELETE_FROM = new Set<string>(['students', 'job_candidates', 'inquiries', 'custom_audience_contacts', ...IMPORTS.map((t) => t.key)]);

// Deletes the chosen people from the lists they were chosen in. Campaign history stays, and so does every "no messages" choice.
export async function deleteAudience(expected: number, ...choice: [AudienceFilterCriteria, 'all_filtered' | 'manual', string[]?, string[]?]) {
  const people = await resolveSelectedRecipients(choice[0], choice[1], choice[2], choice[3], true);
  if (people.length !== expected) return { changed: true as const, found: people.length };
  const ids = new Map<string, string[]>();
  for (const ref of people.flatMap((p) => p.refs ?? [])) {
    const at = ref.indexOf(':');
    const table = ref.slice(0, at);
    if (DELETE_FROM.has(table)) ids.set(table, [...(ids.get(table) ?? []), ref.slice(at + 1)]);
  }
  const keep = people.filter((p) => p.whatsappOptOut || p.emailOptOut).flatMap((p) => {
    const mobile = normalizeMobile(p.mobile);
    const email = normalizeEmail(p.email);
    const key = mobile ? 'mob:' + mobile : email ? 'eml:' + email : '';
    return key ? [{ key, p }] : [];
  });
  const connection = await getPool().getConnection();
  let rows = 0;
  try {
    await connection.beginTransaction();
    for (const [table, list] of ids) {
      for (let i = 0; i < list.length; i += 1000) {
        const part = list.slice(i, i + 1000);
        rows += Number((await connection.query(`DELETE FROM "${table}" WHERE id IN (${part.map(() => '?').join(', ')})`, part)).affectedRows);
      }
    }
    for (const { key, p } of keep) {
      await connection.query(`INSERT INTO recipient_preferences (id, "contactKey", "whatsappConsent", "emailConsent", "whatsappOptOut", "emailOptOut", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, NOW(3)) ON DUPLICATE KEY UPDATE
        "whatsappOptOut" = "whatsappOptOut" OR VALUES("whatsappOptOut"), "emailOptOut" = "emailOptOut" OR VALUES("emailOptOut"), "updatedAt" = NOW(3)`,
        [randomUUID(), key, p.whatsappConsent, p.emailConsent, p.whatsappOptOut, p.emailOptOut]);
    }
    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    await connection.release();
  }
  return { deleted: people.length, rows };
}

type PersonChanges = { name?: string; mobile?: string; email?: string; course?: string; city?: string; doNotSend?: boolean; whatsappConsent?: true };
// Where each detail is stored. Students keep their course as a link, so it is set separately.
const EDIT_COLUMNS: Record<string, { name: string; course?: string; normalized?: boolean }> = {
  students: { name: 'fullName', normalized: true },
  job_candidates: { name: 'fullName', course: 'courseName', normalized: true },
  inquiries: { name: 'fullName', course: 'courseInterest', normalized: true },
  custom_audience_contacts: { name: 'fullName', course: 'courseName', normalized: true },
  ...Object.fromEntries(IMPORTS.map((t) => [t.key, { name: t.name, course: t.course }])),
};

// Changes one person on all their rows in the lists being viewed. Returns a message when the change is not possible.
export async function editPerson(contactKey: string, audienceSources: AudienceSourceKey[], changes: PersonChanges): Promise<string | null> {
  const [person] = await resolveSelectedRecipients({ audienceSources, excelUploadId: ALL_UPLOADS }, 'manual', [contactKey], [], true);
  if (!person) return 'This person is no longer in the list. Refresh the page.';
  if (changes.mobile && !isValidMobile(changes.mobile)) return 'Enter a valid mobile number';
  if (changes.email && !isValidEmail(changes.email)) return 'Enter a valid email address';
  const refs = (person.refs ?? []).map((ref) => [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)]).filter(([t]) => EDIT_COLUMNS[t]);

  let courseId: string | undefined;
  if (changes.course !== undefined) {
    const courses = new Set<string>();
    for (const [table, id] of refs) {
      const column = EDIT_COLUMNS[table].course;
      const { rows } = column ? await sqlQuery(`SELECT "${column}" AS course FROM "${table}" WHERE id = $1`, [id])
        : await sqlQuery('SELECT c.name AS course FROM students s LEFT JOIN courses c ON c.id = s."courseId" WHERE s.id = $1', [id]);
      courses.add(String(rows[0]?.course ?? '').trim().toLowerCase());
    }
    if (courses.size > 1) return 'This person has rows with different courses, so the course cannot be changed here. Nothing was saved.';
    if (refs.some(([t]) => t === 'students') && changes.course) {
      courseId = (await getPrisma().course.findFirst({ where: { name: changes.course }, select: { id: true } }))?.id;
      if (!courseId) return 'Choose a course from the list';
    }
  }

  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    // Allowing messages again must clear the mark wherever it is, or it would still block.
    if (changes.doNotSend === false) {
      for (const t of IMPORTS) {
        await connection.query(`UPDATE ${t.key} i SET "doNotSend" = 'No' WHERE NULLIF(TRIM(i."doNotSend"), '') IS NOT NULL
          AND ((? <> '' AND ${IMPORT_MOBILE} = ?) OR (? <> '' AND ${IMPORT_EMAIL} = ?))`,
          [normalizeMobile(person.mobile), normalizeMobile(person.mobile), normalizeEmail(person.email), normalizeEmail(person.email)]);
      }
    }
    for (const [table, id] of refs) {
      const map = EDIT_COLUMNS[table];
      const set: Record<string, string | null> = {};
      if (changes.name !== undefined) set[map.name] = changes.name;
      if (changes.city !== undefined) set.city = changes.city || null;
      if (changes.mobile !== undefined) {
        set.mobile = changes.mobile || null;
        if (map.normalized) set.mobileNormalized = normalizeMobile(changes.mobile) || null;
      }
      if (changes.email !== undefined) {
        set.email = changes.email || null;
        if (map.normalized) set.emailNormalized = normalizeEmail(changes.email) || null;
      }
      if (changes.course !== undefined) {
        if (map.course) set[map.course] = changes.course || null;
        else set.courseId = courseId ?? null;
      }
      if (changes.doNotSend === true && !map.normalized) set.doNotSend = 'Yes';
      const keys = Object.keys(set);
      if (keys.length) await connection.query(`UPDATE "${table}" SET ${keys.map((k) => `"${k}" = ?`).join(', ')} WHERE id = ?`, [...Object.values(set), id]);
    }
    // Consent belongs to the old number, but someone who opted out stays opted out on the new one.
    const optOuts = await connection.query('SELECT "whatsappOptOut" AS wa, "emailOptOut" AS em FROM recipient_preferences WHERE "contactKey" = ?', [contactKey]);
    const mobile = normalizeMobile(changes.mobile ?? person.mobile);
    const email = normalizeEmail(changes.email ?? person.email);
    const key = mobile ? 'mob:' + mobile : email ? 'eml:' + email : '';
    if (optOuts[0] && (optOuts[0].wa || optOuts[0].em) && key && key !== contactKey && !person.studentId) {
      await connection.query(`INSERT INTO recipient_preferences (id, "contactKey", "whatsappConsent", "emailConsent", "whatsappOptOut", "emailOptOut", "updatedAt")
        VALUES (?, ?, false, true, ?, ?, NOW(3)) ON DUPLICATE KEY UPDATE
        "whatsappOptOut" = "whatsappOptOut" OR VALUES("whatsappOptOut"), "emailOptOut" = "emailOptOut" OR VALUES("emailOptOut"), "updatedAt" = NOW(3)`,
        [randomUUID(), key, optOuts[0].wa, optOuts[0].em]);
    }
    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    await connection.release();
  }
  // The admin confirmed the person agreed to messages on the number now saved. An opt-out still wins.
  const ref = person.refs?.[0];
  if (changes.whatsappConsent && ref) {
    const now = (await resolveSelectedRecipients({ audienceSources, excelUploadId: ALL_UPLOADS }, 'all_filtered', [], [], true)).find((p) => p.refs?.includes(ref));
    if (now) await recordWhatsappConsent({ audienceSources, excelUploadId: ALL_UPLOADS }, 'manual', [now.contactKey]);
  }
  return null;
}

// Saves WhatsApp consent the admin has confirmed for the chosen people. Anyone who opted out stays opted out.
export async function recordWhatsappConsent(...choice: [AudienceFilterCriteria, 'all_filtered' | 'manual', string[]?, string[]?]) {
  const people = await resolveSelectedRecipients(...choice);
  const optedOut = people.filter((p) => p.whatsappOptOut).length;
  const invalidMobile = people.filter((p) => !p.whatsappOptOut && !p.hasValidMobile).length;
  const chosen = people.filter((p) => !p.whatsappOptOut && !p.whatsappConsent && p.hasValidMobile);
  const prisma = getPrisma();
  for (let i = 0; i < chosen.length; i += 500) {
    const part = chosen.slice(i, i + 500);
    await prisma.recipientPreference.createMany({ skipDuplicates: true,
      data: part.map((p) => ({ contactKey: p.contactKey, studentId: p.studentId, whatsappConsent: true })) });
    await prisma.recipientPreference.updateMany({
      where: { whatsappOptOut: false, OR: [{ contactKey: { in: part.map((p) => p.contactKey) } }, { studentId: { in: part.flatMap((p) => p.studentId ?? []) } }] },
      data: { whatsappConsent: true } });
  }
  return { recorded: chosen.length, optedOut, invalidMobile };
}

export async function updateRecipientPreference(
  contactKey: string,
  studentId: string | null,
  prefs: {
    whatsappConsent?: boolean;
    emailConsent?: boolean;
    whatsappOptOut?: boolean;
    emailOptOut?: boolean;
  }
) {
  const prisma = getPrisma();
  return prisma.recipientPreference.upsert({
    where: { contactKey },
    update: {
      ...(prefs.whatsappConsent !== undefined ? { whatsappConsent: prefs.whatsappConsent } : {}),
      ...(prefs.emailConsent !== undefined ? { emailConsent: prefs.emailConsent } : {}),
      ...(prefs.whatsappOptOut !== undefined ? { whatsappOptOut: prefs.whatsappOptOut } : {}),
      ...(prefs.emailOptOut !== undefined ? { emailOptOut: prefs.emailOptOut } : {}),
    },
    create: {
      contactKey,
      studentId: studentId || null,
      whatsappConsent: prefs.whatsappConsent ?? false,
      emailConsent: prefs.emailConsent ?? true,
      whatsappOptOut: prefs.whatsappOptOut ?? false,
      emailOptOut: prefs.emailOptOut ?? false,
    },
  });
}

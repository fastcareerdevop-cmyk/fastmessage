import * as XLSX from 'xlsx';
import { getPool, getPrisma } from '../config/db.js';
import { isValidEmail, isValidMobile } from '../utils/validators.js';

export type AudienceSourceKey =
  | 'all_students'
  | 'registered_student'
  | 'enrolled_student'
  | 'job_candidates'
  | 'new_inquiries'
  | 'existing_customers'
  | 'custom_audience';

export interface AudienceFilterCriteria {
  date?: string;
  amount?: string;
  customMessage?: string;
  templateValues?: Record<string, string>;
  templateValuesByMobile?: Record<string, Record<string, string>>;
  audienceSources?: AudienceSourceKey[];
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
  hasValidMobile: boolean;
  hasValidEmail: boolean;
}

const SOURCE_LABELS: Record<AudienceSourceKey, string> = {
  all_students: 'All Students',
  registered_student: 'Registered Students',
  enrolled_student: 'Enrolled Students',
  job_candidates: 'Job Candidates',
  new_inquiries: 'New Inquiries',
  existing_customers: 'Existing Customers',
  custom_audience: 'Custom Audience',
};

function computeOrderDateRange(
  orderDate?: string,
  startDate?: string,
  endDate?: string
): { from?: Date; to?: Date } {
  if (!orderDate || orderDate === 'All Dates') return {};

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  switch (orderDate) {
    case 'Today':
      return { from: startOfToday, to: endOfToday };
    case 'Last 7 Days': {
      const from = new Date(startOfToday);
      from.setDate(from.getDate() - 6);
      return { from, to: endOfToday };
    }
    case 'Last 30 Days': {
      const from = new Date(startOfToday);
      from.setDate(from.getDate() - 29);
      return { from, to: endOfToday };
    }
    case 'Last 3 Months': {
      const from = new Date(startOfToday);
      from.setMonth(from.getMonth() - 3);
      return { from, to: endOfToday };
    }
    case 'Custom Date Range': {
      const from = startDate ? new Date(`${startDate}T00:00:00.000Z`) : undefined;
      const to = endDate ? new Date(`${endDate}T23:59:59.999Z`) : undefined;
      return {
        from: from && !Number.isNaN(from.getTime()) ? from : undefined,
        to: to && !Number.isNaN(to.getTime()) ? to : undefined,
      };
    }
    default:
      return {};
  }
}

function normalizeSources(input?: AudienceSourceKey[]): AudienceSourceKey[] {
  if (!input || input.length === 0) return ['all_students'];
  const valid = new Set<AudienceSourceKey>([
    'all_students',
    'registered_student',
    'enrolled_student',
    'job_candidates',
    'new_inquiries',
    'existing_customers',
    'custom_audience',
  ]);
  const filtered = input.filter((s) => valid.has(s));
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ['all_students'];
}

function buildAudienceCteSql(sources: AudienceSourceKey[]) {
  const includeAll = sources.includes('all_students');
  const includeRegistered = includeAll || sources.includes('registered_student');
  const includeEnrolled = includeAll || sources.includes('enrolled_student');
  const includeCustomers = includeAll || sources.includes('existing_customers');
  const includeJobCandidates = includeAll || sources.includes('job_candidates');
  const includeInquiries = includeAll || sources.includes('new_inquiries');
  const includeCustom = includeAll || sources.includes('custom_audience');

  const unionParts: string[] = [];

  if (includeRegistered || includeEnrolled || includeCustomers) {
    const studentFilters: string[] = [];
    if (!includeAll) {
      const ors: string[] = [];
      if (includeRegistered) ors.push(`s."sourceCategory" = 'registered_student'`);
      if (includeEnrolled)
        ors.push(`s."enrollmentStatus" = 'Enrolled' OR s."sourceCategory" = 'enrolled_student'`);
      if (includeCustomers) ors.push(`s."isCustomer" = true OR ord."orderNumber" IS NOT NULL`);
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
        COALESCE(enr.status, s."enrollmentStatus", 'Pending') AS enrollment_status,
        ord."orderNumber" AS order_id,
        ord."createdAt" AS order_date,
        COALESCE(lb."bookingStatus", 'Not Booked') AS lecture_booking,
        s.city AS city,
        COALESCE(sa."attemptLabel", s.attempt, '1st Attempt') AS attempt,
        CASE
          WHEN s."enrollmentStatus" = 'Enrolled' THEN 'Enrolled Students'
          ELSE 'Registered Students'
        END AS source_label,
        1 AS priority,
        s."createdAt" AS record_created_at
      FROM students s
      LEFT JOIN courses c ON c.id = s."courseId"
      LEFT JOIN LATERAL (
        SELECT o."orderNumber", o."createdAt"
        FROM orders o
        WHERE o."studentId" = s.id
        ORDER BY o."createdAt" DESC
        LIMIT 1
      ) ord ON true
      LEFT JOIN LATERAL (
        SELECT e.status
        FROM enrollments e
        WHERE e."studentId" = s.id
        ORDER BY e."createdAt" DESC
        LIMIT 1
      ) enr ON true
      LEFT JOIN LATERAL (
        SELECT l."bookingStatus"
        FROM lecture_bookings l
        WHERE l."studentId" = s.id
        ORDER BY l."createdAt" DESC
        LIMIT 1
      ) lb ON true
      LEFT JOIN LATERAL (
        SELECT a."attemptLabel"
        FROM student_attempts a
        WHERE a."studentId" = s.id
        ORDER BY a."createdAt" DESC
        LIMIT 1
      ) sa ON true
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
        ord."orderNumber" AS order_id,
        ord."createdAt" AS order_date,
        COALESCE(lb."bookingStatus", 'Not Booked') AS lecture_booking,
        COALESCE(s.city, jc.city) AS city,
        COALESCE(s.attempt, jc.attempt, '1st Attempt') AS attempt,
        'Job Candidates' AS source_label,
        2 AS priority,
        jc."createdAt" AS record_created_at
      FROM job_candidates jc
      LEFT JOIN students s ON s.id = jc."studentId"
        OR (jc."studentId" IS NULL AND NULLIF(jc."mobileNormalized", '') IS NOT NULL AND s."mobileNormalized" = jc."mobileNormalized")
        OR (jc."studentId" IS NULL AND NULLIF(jc."emailNormalized", '') IS NOT NULL AND s."emailNormalized" = jc."emailNormalized")
      LEFT JOIN courses c ON c.id = s."courseId"
      LEFT JOIN LATERAL (
        SELECT o."orderNumber", o."createdAt" FROM orders o WHERE o."studentId" = s.id ORDER BY o."createdAt" DESC LIMIT 1
      ) ord ON true
      LEFT JOIN LATERAL (
        SELECT l."bookingStatus" FROM lecture_bookings l WHERE l."studentId" = s.id ORDER BY l."createdAt" DESC LIMIT 1
      ) lb ON true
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
        ord."orderNumber" AS order_id,
        ord."createdAt" AS order_date,
        COALESCE(lb."bookingStatus", 'Not Booked') AS lecture_booking,
        COALESCE(s.city, inq.city) AS city,
        COALESCE(s.attempt, inq.attempt, '1st Attempt') AS attempt,
        'New Inquiries' AS source_label,
        3 AS priority,
        inq."createdAt" AS record_created_at
      FROM inquiries inq
      LEFT JOIN students s ON s.id = inq."studentId"
        OR (inq."studentId" IS NULL AND NULLIF(inq."mobileNormalized", '') IS NOT NULL AND s."mobileNormalized" = inq."mobileNormalized")
        OR (inq."studentId" IS NULL AND NULLIF(inq."emailNormalized", '') IS NOT NULL AND s."emailNormalized" = inq."emailNormalized")
      LEFT JOIN courses c ON c.id = s."courseId"
      LEFT JOIN LATERAL (
        SELECT o."orderNumber", o."createdAt" FROM orders o WHERE o."studentId" = s.id ORDER BY o."createdAt" DESC LIMIT 1
      ) ord ON true
      LEFT JOIN LATERAL (
        SELECT l."bookingStatus" FROM lecture_bookings l WHERE l."studentId" = s.id ORDER BY l."createdAt" DESC LIMIT 1
      ) lb ON true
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
        ord."orderNumber" AS order_id,
        ord."createdAt" AS order_date,
        COALESCE(lb."bookingStatus", 'Not Booked') AS lecture_booking,
        COALESCE(s.city, ca.city) AS city,
        COALESCE(s.attempt, ca.attempt, '1st Attempt') AS attempt,
        'Custom Audience' AS source_label,
        4 AS priority,
        ca."createdAt" AS record_created_at
      FROM custom_audience_contacts ca
      LEFT JOIN students s ON s.id = ca."studentId"
        OR (ca."studentId" IS NULL AND NULLIF(ca."mobileNormalized", '') IS NOT NULL AND s."mobileNormalized" = ca."mobileNormalized")
        OR (ca."studentId" IS NULL AND NULLIF(ca."emailNormalized", '') IS NOT NULL AND s."emailNormalized" = ca."emailNormalized")
      LEFT JOIN courses c ON c.id = s."courseId"
      LEFT JOIN LATERAL (
        SELECT o."orderNumber", o."createdAt" FROM orders o WHERE o."studentId" = s.id ORDER BY o."createdAt" DESC LIMIT 1
      ) ord ON true
      LEFT JOIN LATERAL (
        SELECT l."bookingStatus" FROM lecture_bookings l WHERE l."studentId" = s.id ORDER BY l."createdAt" DESC LIMIT 1
      ) lb ON true
    `);
  }

  return unionParts.join('\nUNION ALL\n');
}

function buildWhereClause(criteria: AudienceFilterCriteria) {
  const conditions: string[] = [];
  const params: unknown[] = [];

  const pushParam = (val: unknown) => {
    params.push(val);
    return `$${params.length}`;
  };

  // Filter 1: Course
  if (criteria.course && criteria.course !== 'All Courses') {
    const p = pushParam(criteria.course.trim().toLowerCase());
    conditions.push(`LOWER(TRIM(COALESCE(d.course, ''))) = ${p}`);
  }

  // Filter 2: Enrollment Status
  if (criteria.enrollment && criteria.enrollment !== 'All') {
    const p = pushParam(criteria.enrollment.trim().toLowerCase());
    conditions.push(`LOWER(TRIM(COALESCE(d.enrollment_status, ''))) = ${p}`);
  }

  // Filter 3: Order Date
  const { from, to } = computeOrderDateRange(
    criteria.orderDate,
    criteria.startDate,
    criteria.endDate
  );
  if (from) {
    const p = pushParam(from);
    conditions.push(`d.order_date IS NOT NULL AND d.order_date >= ${p}`);
  }
  if (to) {
    const p = pushParam(to);
    conditions.push(`d.order_date IS NOT NULL AND d.order_date <= ${p}`);
  }

  // Filter 4: Lecture Booking
  if (criteria.lectureBooking && criteria.lectureBooking !== 'All') {
    const p = pushParam(criteria.lectureBooking.trim().toLowerCase());
    conditions.push(`LOWER(TRIM(COALESCE(d.lecture_booking, 'Not Booked'))) = ${p}`);
  }

  // Filter 5: Student Name (partial, case-insensitive)
  if (criteria.studentName && criteria.studentName.trim()) {
    const p = pushParam(`%${criteria.studentName.trim()}%`);
    conditions.push(`d.student_name ILIKE ${p}`);
  }

  // Filter 6: Mobile Number (complete or partial)
  if (criteria.mobile && criteria.mobile.trim()) {
    const raw = criteria.mobile.trim();
    const digits = raw.replace(/\D/g, '');
    const pRaw = pushParam(`%${raw}%`);
    if (digits) {
      const pDigits = pushParam(`%${digits}%`);
      conditions.push(
        `(COALESCE(d.mobile, '') ILIKE ${pRaw} OR COALESCE(d.mobile_normalized, '') LIKE ${pDigits})`
      );
    } else {
      conditions.push(`COALESCE(d.mobile, '') ILIKE ${pRaw}`);
    }
  }

  // Filter 7: City (single partial or multi-select cities)
  if (criteria.cities && criteria.cities.length > 0) {
    const cleaned = criteria.cities.map((c) => c.trim().toLowerCase()).filter(Boolean);
    if (cleaned.length > 0) {
      const p = pushParam(cleaned);
      conditions.push(`LOWER(TRIM(COALESCE(d.city, ''))) = ANY(${p}::text[])`);
    }
  } else if (criteria.city && criteria.city.trim()) {
    const rawCities = criteria.city
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    if (rawCities.length > 1) {
      const p = pushParam(rawCities.map((c) => c.toLowerCase()));
      conditions.push(`LOWER(TRIM(COALESCE(d.city, ''))) = ANY(${p}::text[])`);
    } else {
      const p = pushParam(`%${rawCities[0]}%`);
      conditions.push(`COALESCE(d.city, '') ILIKE ${p}`);
    }
  }

  // Filter 8: Attempt
  if (criteria.attempt && criteria.attempt !== 'All Attempts') {
    const p = pushParam(criteria.attempt.trim().toLowerCase());
    conditions.push(`LOWER(TRIM(COALESCE(d.attempt, ''))) = ${p}`);
  }

  // Quick Search across fields
  if (criteria.search && criteria.search.trim()) {
    const p = pushParam(`%${criteria.search.trim()}%`);
    conditions.push(`(
      d.student_name ILIKE ${p}
      OR COALESCE(d.email, '') ILIKE ${p}
      OR COALESCE(d.mobile, '') ILIKE ${p}
      OR COALESCE(d.registration_id, '') ILIKE ${p}
      OR COALESCE(d.city, '') ILIKE ${p}
      OR COALESCE(d.course, '') ILIKE ${p}
    )`);
  }

  return {
    whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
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
    orderDate: `d.order_date ${dir} NULLS LAST`,
    lectureBooking: `COALESCE(d.lecture_booking, '') ${dir}`,
    city: `COALESCE(d.city, '') ${dir}`,
    attempt: `COALESCE(d.attempt, '') ${dir}`,
    createdAt: `d.record_created_at ${dir}`,
  };
  return map[sortBy || 'createdAt'] || `d.record_created_at DESC`;
}

function mapRowToRecord(row: any): AudienceRecord {
  const mobile = row.mobile || null;
  const email = row.email || null;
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
    sources: Array.isArray(row.sources) ? row.sources : [],
    whatsappConsent: row.whatsapp_consent ?? false,
    emailConsent: row.email_consent ?? true,
    whatsappOptOut: row.whatsapp_opt_out ?? false,
    emailOptOut: row.email_opt_out ?? false,
    hasValidMobile: isValidMobile(mobile),
    hasValidEmail: isValidEmail(email),
  };
}

export async function queryFilteredAudience(
  criteria: AudienceFilterCriteria,
  options?: { fetchAll?: boolean }
) {
  const pool = await getPool();
  const sources = normalizeSources(criteria.audienceSources);
  const unionSql = buildAudienceCteSql(sources);

  if (!unionSql) {
    return {
      items: [] as AudienceRecord[],
      total: 0,
      page: 1,
      limit: 50,
      totalPages: 0,
    };
  }

  const { whereSql, params } = buildWhereClause(criteria);
  const orderSql = resolveSortSql(criteria.sortBy, criteria.sortOrder);

  const page = Math.max(1, Number(criteria.page || 1));
  const limit = Math.max(1, Math.min(200, Number(criteria.limit || 50)));
  const offset = (page - 1) * limit;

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
        (ARRAY_AGG(r.student_id ORDER BY r.priority ASC, r.record_created_at DESC) FILTER (WHERE r.student_id IS NOT NULL))[1] AS student_id,
        (ARRAY_AGG(r.registration_id ORDER BY r.priority ASC) FILTER (WHERE r.registration_id IS NOT NULL))[1] AS registration_id,
        (ARRAY_AGG(r.student_name ORDER BY r.priority ASC))[1] AS student_name,
        (ARRAY_AGG(r.email ORDER BY r.priority ASC) FILTER (WHERE NULLIF(r.email, '') IS NOT NULL))[1] AS email,
        (ARRAY_AGG(r.email_normalized ORDER BY r.priority ASC) FILTER (WHERE NULLIF(r.email_normalized, '') IS NOT NULL))[1] AS email_normalized,
        (ARRAY_AGG(r.mobile ORDER BY r.priority ASC) FILTER (WHERE NULLIF(r.mobile, '') IS NOT NULL))[1] AS mobile,
        (ARRAY_AGG(r.mobile_normalized ORDER BY r.priority ASC) FILTER (WHERE NULLIF(r.mobile_normalized, '') IS NOT NULL))[1] AS mobile_normalized,
        (ARRAY_AGG(r.course ORDER BY r.priority ASC) FILTER (WHERE NULLIF(r.course, '') IS NOT NULL))[1] AS course,
        (ARRAY_AGG(r.enrollment_status ORDER BY r.priority ASC))[1] AS enrollment_status,
        (ARRAY_AGG(r.order_id ORDER BY r.priority ASC) FILTER (WHERE r.order_id IS NOT NULL))[1] AS order_id,
        MAX(r.order_date) AS order_date,
        (ARRAY_AGG(r.lecture_booking ORDER BY r.priority ASC))[1] AS lecture_booking,
        (ARRAY_AGG(r.city ORDER BY r.priority ASC) FILTER (WHERE NULLIF(r.city, '') IS NOT NULL))[1] AS city,
        (ARRAY_AGG(r.attempt ORDER BY r.priority ASC) FILTER (WHERE NULLIF(r.attempt, '') IS NOT NULL))[1] AS attempt,
        ARRAY_AGG(DISTINCT r.source_label) AS sources,
        MAX(r.record_created_at) AS record_created_at
      FROM raw_audience r
      GROUP BY 1
    ),
    enriched AS (
      SELECT
        d.canonical_key AS contact_key,
        d.*,
        COALESCE(rp."whatsappConsent", false) AS whatsapp_consent,
        COALESCE(rp."emailConsent", true) AS email_consent,
        COALESCE(rp."whatsappOptOut", false) AS whatsapp_opt_out,
        COALESCE(rp."emailOptOut", false) AS email_opt_out
      FROM deduped d
      LEFT JOIN recipient_preferences rp
        ON rp."contactKey" = d.canonical_key OR (d.student_id IS NOT NULL AND rp."studentId" = d.student_id)
    )
  `;

  // Re-alias enriched as `d` for whereSql / orderSql compatibility
  const baseQuery = `
    ${cteSql}
    SELECT d.*, COUNT(*) OVER()::int AS full_count
    FROM enriched d
    ${whereSql}
    ORDER BY ${orderSql}
  `;

  if (options?.fetchAll) {
    const res = await pool.query(baseQuery, params);
    const items = res.rows.map(mapRowToRecord);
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

  const res = await pool.query(`${baseQuery} LIMIT ${limitParam} OFFSET ${offsetParam}`, pagedParams);
  const total = res.rows.length > 0 ? Number(res.rows[0].full_count) : 0;
  const items = res.rows.map(mapRowToRecord);

  // If offset > 0 and page is empty (e.g. out-of-range page), fetch exact count
  let resolvedTotal = total;
  if (res.rows.length === 0 && offset > 0) {
    const countRes = await pool.query(
      `${cteSql} SELECT COUNT(*)::int AS cnt FROM enriched d ${whereSql}`,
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
  const pool = await getPool();

  const [courses, citiesRes, sourceCountsRes] = await Promise.all([
    prisma.course.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
    pool.query(`
      SELECT DISTINCT TRIM(city) AS city FROM (
        SELECT city FROM students WHERE NULLIF(TRIM(city), '') IS NOT NULL
        UNION
        SELECT city FROM job_candidates WHERE NULLIF(TRIM(city), '') IS NOT NULL
        UNION
        SELECT city FROM inquiries WHERE NULLIF(TRIM(city), '') IS NOT NULL
        UNION
        SELECT city FROM custom_audience_contacts WHERE NULLIF(TRIM(city), '') IS NOT NULL
      ) t ORDER BY city ASC
    `),
    pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM students) AS all_students,
        (SELECT COUNT(*)::int FROM students WHERE "sourceCategory" = 'registered_student') AS registered_student,
        (SELECT COUNT(*)::int FROM students WHERE "enrollmentStatus" = 'Enrolled') AS enrolled_student,
        (SELECT COUNT(*)::int FROM job_candidates) AS job_candidates,
        (SELECT COUNT(*)::int FROM inquiries) AS new_inquiries,
        (SELECT COUNT(*)::int FROM students WHERE "isCustomer" = true) AS existing_customers,
        (SELECT COUNT(*)::int FROM custom_audience_contacts) AS custom_audience
    `),
  ]);

  const countsRow = sourceCountsRes.rows[0] || {};
  const audienceSources = (Object.keys(SOURCE_LABELS) as AudienceSourceKey[]).map((key) => ({
    key,
    label: SOURCE_LABELS[key],
    count: Number(countsRow[key] || 0),
  }));

  return {
    courses: courses.map((c: any) => c.name),
    cities: citiesRes.rows.map((r: any) => r.city),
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
  excludedContactKeys?: string[]
): Promise<AudienceRecord[]> {
  const { items } = await queryFilteredAudience(criteria, { fetchAll: true });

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

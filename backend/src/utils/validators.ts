export function normalizeMobile(raw?: string | null): string {
  if (!raw) return '';
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  if (digits.length >= 10 && digits.length <= 15) return digits;
  return '';
}

export function isValidMobile(raw?: string | null): boolean {
  if (!raw) return false;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 10) return /^[6-9]\d{9}$/.test(digits);
  if (digits.length === 11 && digits.startsWith('0')) return /^0[6-9]\d{9}$/.test(digits);
  if (digits.length === 12 && digits.startsWith('91')) return /^91[6-9]\d{9}$/.test(digits);
  return digits.length >= 10 && digits.length <= 15;
}

export function normalizeEmail(raw?: string | null): string {
  if (!raw) return '';
  return String(raw).trim().toLowerCase();
}

export function isValidEmail(raw?: string | null): boolean {
  if (!raw) return false;
  const email = normalizeEmail(raw);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export const SUPPORTED_TEMPLATE_VARIABLES = [
  'date', 'amount', 'custom_message',
  'student_name',
  'email',
  'mobile',
  'course',
  'city',
  'registration_id',
  'order_id',
  'enrollment_status',
] as const;

export interface RecipientVariableData {
  date?: string;
  amount?: string;
  customMessage?: string;
  studentName?: string | null;
  email?: string | null;
  mobile?: string | null;
  course?: string | null;
  city?: string | null;
  registrationId?: string | null;
  orderId?: string | null;
  enrollmentStatus?: string | null;
  // Values for Teleobi positional placeholders ({{1}}, {{2}}…). Each value may itself use named fields.
  templateValues?: Record<string, string>;
}

export function renderTemplateText(template: string, data: RecipientVariableData): string {
  const vars: Record<string, string> = {
    date: data.date || '',
    amount: data.amount || '',
    custom_message: data.customMessage || '',
    student_name: data.studentName || 'Student',
    email: data.email || '',
    mobile: data.mobile || '',
    course: data.course || 'Course',
    city: data.city || '',
    registration_id: data.registrationId || '',
    order_id: data.orderId || '',
    enrollment_status: data.enrollmentStatus || '',
  };

  const named = (text: string) => text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    const normalizedKey = String(key).toLowerCase();
    return Object.prototype.hasOwnProperty.call(vars, normalizedKey) ? vars[normalizedKey] : match;
  });
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    if (/^\d+$/.test(key)) {
      const value = data.templateValues?.[String(Number(key))];
      return typeof value === 'string' && value.trim() ? named(value.trim()) : match;
    }
    return named(match);
  });
}

export function positionalPlaceholders(template: string): string[] {
  const found = new Set<string>();
  for (const m of template.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) found.add(String(Number(m[1])));
  return Array.from(found).sort((a, b) => Number(a) - Number(b));
}

export function extractTemplateVariables(template: string): string[] {
  const matches = template.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g);
  const found = new Set<string>();
  for (const m of matches) {
    found.add(m[1].toLowerCase());
  }
  return Array.from(found);
}

// Campaign values for {{1}}…{{n}}: one set for everyone, overridden per student by mobile number.
export function recipientTemplateValues(
  criteria: { templateValues?: Record<string, string>; templateValuesByMobile?: Record<string, Record<string, string>> } | null | undefined,
  mobile?: string | null
): Record<string, string> | undefined {
  const own = criteria?.templateValuesByMobile?.[normalizeMobile(mobile)];
  if (!criteria?.templateValues && !own) return undefined;
  const merged: Record<string, string> = { ...(criteria?.templateValues || {}) };
  for (const [k, v] of Object.entries(own || {})) if (typeof v === 'string' && v.trim()) merged[k] = v;
  return merged;
}

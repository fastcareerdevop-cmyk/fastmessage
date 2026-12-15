import { normalizeMobile, SUPPORTED_TEMPLATE_VARIABLES, extractTemplateVariables } from '../utils/validators.js';
import type { WhatsAppPayload, SendMessageResult } from './messagingService.js';

export interface NotificationContext {
  approved: boolean;
  consent: boolean;
  eventId: string;
  templateBody: string;
  fields: Record<string, string | null | undefined>;
}

function routes() {
  const config = JSON.parse(process.env.WHATSAPP_TEMPLATE_MAP || '{}');
  const result = new Map<string, { url: string; fields: string[] }>();
  for (const [key, item] of Object.entries<any>(config)) {
    if (!/^[a-z0-9_]+:[a-zA-Z_]+$/.test(key) ||
        typeof item.env !== 'string' || !/^WHATSAPP_WEBHOOK_URL(_[A-Z0-9_]+)?$/.test(item.env) ||
        !Array.isArray(item.fields) || !item.fields.every((f: any) => SUPPORTED_TEMPLATE_VARIABLES.includes(f))) {
      throw new Error('Invalid template mapping');
    }
    const url = new URL(process.env[item.env] || '');
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid endpoint');
    result.set(key, { url: url.href, fields: item.fields });
  }
  return result;
}

export function checkTeleobi() {
  try {
    if (process.env.WHATSAPP_ENABLED === 'true' && routes().size) {
      return { ok: true, message: 'Teleobi configuration valid locally. No request sent.' };
    }
  } catch { /* never return URL parsing errors */ }
  return { ok: false, message: 'Check Teleobi enable flag, template map and HTTPS endpoints.' };
}

export async function sendTeleobi(payload: WhatsAppPayload): Promise<SendMessageResult> {
  const fail = (errorMessage: string) => ({ success: false, errorMessage, isTemporaryError: false });
  const context = payload.notification;
  if (process.env.WHATSAPP_ENABLED !== 'true') return fail('Teleobi disabled');
  if (!context?.approved || !context.consent) return fail('Approval and current consent required');
  const phone = normalizeMobile(payload.toMobile);
  if (!/^91[6-9]\d{9}$/.test(phone)) return fail('Invalid Indian mobile');
  let route;
  try {
    route = routes().get(payload.templateName + ':' + (payload.languageCode || 'en'));
  } catch { return fail('Invalid Teleobi configuration'); }
  if (!route) return fail('Unmapped Teleobi template or language');
  const required = extractTemplateVariables(context.templateBody);
  if (required.some(f => !route.fields.includes(f)) || route.fields.some(f => !required.includes(f))) {
    return fail('Template fields differ from Teleobi mapping');
  }
  const values: Record<string, string | null | undefined> = { ...context.fields, mobile: phone };
  const variables = route.fields.map(f => values[f]?.trim());
  if (variables.some(v => !v)) return fail('Missing Teleobi template value');
  const named = Object.fromEntries(route.fields.map((f,i) => [f, variables[i]]));
  const body = {
    phone, mobile: phone, phoneNumber: '+' + phone, eventId: context.eventId,
    templateName: payload.templateName, languageCode: payload.languageCode || 'en',
    studentName: named.student_name, courseName: named.course, customMessage: named.custom_message,
    ...named, variables,
  };
  try {
    const response = await fetch(route.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) return fail('Teleobi HTTP ' + response.status);
    if (/parameter of type text is missing text value/i.test(text)) return fail('Teleobi rejected template values');
    let data;
    try { data = JSON.parse(text); } catch { /* plain text acknowledgement */ }
    if (data?.error || data?.success === false || data?.ok === false ||
        /^(failed|failure|error|rejected)$/i.test(data?.status || text.trim())) {
      return fail('Teleobi rejected request');
    }
    return { success: true, rawResponse: { provider: 'Teleobi', httpStatus: response.status } };
  } catch {
    return fail('Teleobi outcome unknown. Check provider before retrying.');
  }
}

import { normalizeMobile, SUPPORTED_TEMPLATE_VARIABLES, extractTemplateVariables, positionalPlaceholders } from '../utils/validators.js';
import type { WhatsAppPayload, SendMessageResult } from './messagingService.js';

export interface NotificationContext {
  approved: boolean;
  consent: boolean;
  eventId: string;
  manualReplyAt?: string;
  // Set when sending a campaign: the template and sender checks of the last minute may be used again.
  reuseChecks?: boolean;
  templateBody: string;
  fields: Record<string, string | null | undefined>;
}

type TeleobiRecord = Record<string, any>;

function fieldText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

// Follow list envelopes only. Components and example arrays are not template lists.
function catalogRows(value: any, depth = 0): unknown[] | undefined {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth >= 4) return;
  for (const key of ['templates', 'message_templates', 'messageTemplates', 'items', 'docs',
    'records', 'results', 'rows', 'list', 'data', 'result', 'payload']) {
    const rows = catalogRows(value[key], depth + 1);
    if (rows) return rows;
  }
}

function previewBody(row: TeleobiRecord): string {
  let components = row.components ?? row.template_components ?? row.templateComponents ??
    row.content?.components ?? row.message_template?.components;
  if (typeof components === 'string') {
    try { components = JSON.parse(components); } catch { components = []; }
  }
  const part = Array.isArray(components)
    ? components.find(item => fieldText(item?.type).toUpperCase() === 'BODY')
    : components?.body ?? components?.BODY;
  return fieldText(part?.text, part, row.body?.text, row.body, row.body_text, row.bodyText,
    row.template_body?.text, row.template_body, row.templateBody, row.content?.body?.text,
    row.content?.body, row.template_text, row.templateText, row.message_body,
    row.templateBody?.text, row.message_body?.text, row.messageBody, row.content?.text,
    row.text, row.body?.content, part?.content,
    typeof row.content === 'string' && !/^[\s]*[\[{]/.test(row.content) ? row.content : '');

}

// Positions of the quick-reply buttons a flow may use. Opt-out buttons keep their own meaning.
function quickReplyIndexes(row: TeleobiRecord): number[] | undefined {
  let components = row.components ?? row.template_components ?? row.templateComponents ??
    row.content?.components ?? row.message_template?.components;
  if (typeof components === 'string') {
    try { components = JSON.parse(components); } catch { components = []; }
  }
  const part = Array.isArray(components)
    ? components.find(item => fieldText(item?.type).toUpperCase() === 'BUTTONS')
    : components?.buttons ?? components?.BUTTONS;
  const buttons = Array.isArray(part) ? part : part?.buttons ?? row.buttons;
  if (!Array.isArray(buttons)) return undefined;
  const found = buttons.flatMap((b: any, i: number) =>
    fieldText(b?.type).toUpperCase() === 'QUICK_REPLY' &&
    !/\bstop\b|unsubscribe|opt[\s-]?out/i.test(fieldText(b?.text, b?.title)) ? [i] : []);
  return found.length ? found : undefined;
}

// Teleobi "Variable Samples" for {{1}}…{{n}}. Accepts Meta's example.body_text and common flat shapes.
function previewSamples(row: TeleobiRecord): Record<string, string> {
  let components = row.components ?? row.template_components ?? row.templateComponents ??
    row.content?.components ?? row.message_template?.components;
  if (typeof components === 'string') {
    try { components = JSON.parse(components); } catch { components = []; }
  }
  const part = Array.isArray(components)
    ? components.find(item => fieldText(item?.type).toUpperCase() === 'BODY')
    : components?.body ?? components?.BODY;
  const out: Record<string, string> = {};
  const take = (value: unknown) => {
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch { return; }
    }
    if (Array.isArray(value)) {
      const list = Array.isArray(value[0]) ? value[0] : value;
      list.forEach((item: any, i: number) => {
        const key = String(item?.index ?? item?.key ?? item?.position ?? item?.variable ?? i + 1).replace(/[{}\s]/g, '');
        const text = typeof item === 'string' || typeof item === 'number' ? String(item)
          : fieldText(item?.value, item?.sample, item?.example, item?.text, item?.default_value);
        if (/^\d+$/.test(key) && text.trim() && !out[String(Number(key))]) out[String(Number(key))] = text.trim();
      });
    } else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value as Record<string, any>)) {
        const k = key.replace(/[{}\s]/g, '');
        const text = typeof item === 'string' || typeof item === 'number' ? String(item)
          : fieldText(item?.value, item?.sample, item?.example);
        if (/^\d+$/.test(k) && text.trim() && !out[String(Number(k))]) out[String(Number(k))] = text.trim();
      }
    }
  };
  for (const value of [part?.example?.body_text, part?.examples, part?.example, row.example?.body_text,
    row.variable_samples, row.variableSamples, row.sample_values, row.sampleValues, row.samples,
    row.body_variables, row.bodyVariables, row.variables, row.examples, row.example]) {
    if (value != null) take(value);
  }
  // Media header (image, video or document) and Teleobi's sample link for it.
  const head = (Array.isArray(components)
    ? components.find(item => fieldText(item?.type).toUpperCase() === 'HEADER')
    : components?.header ?? components?.HEADER) ??
    (row.header && typeof row.header === 'object' ? row.header : undefined) ?? row.template_header ?? row.templateHeader;
  const format = fieldText(head?.format, head?.type !== 'HEADER' ? head?.type : '', head?.media_type, row.header_type, row.headerType,
    typeof row.header === 'string' ? row.header : '',
    row.header_format, row.headerFormat, row.media_type, row.mediaType).toUpperCase();
  if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(format)) {
    out.header_format = format;
    const handle = head?.example?.header_handle ?? head?.example?.header_url;
    const link = fieldText(Array.isArray(handle) ? handle[0] : handle, head?.url, head?.link, head?.media_url,
      head?.[format.toLowerCase()]?.link, row.header_url, row.headerUrl, row.media_url, row.mediaUrl,
      row.header_media_url, row.header_media, row.header?.url, row.header_handle, head?.header_media);
    if (/^https:\/\//i.test(link)) out.header = link;
  }
  return out;
}

function catalogId(row: TeleobiRecord): string {
  for (const candidate of [row._id, row.id, row.template_id, row.templateId]) {
    const id = candidate?.$oid ?? candidate?._id ?? candidate?.id ?? candidate;
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) continue;
    const value = String(id).trim();
    if (/^[A-Za-z0-9_-]{1,128}$/.test(value)) return value;
  }
  return '';
}

function parseTeleobiPage(body: TeleobiRecord, waba: string, page: number) {
  const rows = catalogRows(body);
  if (!rows) return { error: 'List Templates returned no recognizable list. Check the Teleobi response example.' };
  const templates: CatalogEntry[] = [];
  let previewFields = '';
  const skipped = { status: 0, name: 0, account: 0, unapproved: 0 };
  for (const value of rows) {
    if (!value || typeof value !== 'object') { skipped.status++; continue; }
    const outer = value as TeleobiRecord;
    const nested = outer.template ?? outer.template_data ?? outer.templateData;
    const row = nested && typeof nested === 'object' ? { ...outer, ...nested } : outer;
    const ids = [outer.waba_id, outer.wabaId, row.waba_id, row.wabaId].filter(id => id != null);
    if (ids.some(id => String(id?._id ?? id?.id ?? id) !== waba)) { skipped.account++; continue; }

    // Reject conflicting approval signals and never infer approval from a missing field.
    const statuses = (row === outer ? [outer] : [outer, row]).flatMap(item => [
      item.status, item.template_status, item.templateStatus, item.approval_status,
      item.approvalStatus, item.meta_status, item.metaStatus,
    ]).filter(v => v != null).map(v => fieldText(v, v?.value, v?.name).toUpperCase());
    if (!statuses.length || statuses.includes('')) { skipped.status++; continue; }
    if (statuses.some(status => status !== 'APPROVED')) { skipped.unapproved++; continue; }
    const name = fieldText(row.name, row.template_name, row.templateName);
    if (!name) { skipped.name++; continue; }
    const id = catalogId(outer) || catalogId(row);
    const text = previewBody(row);
    if (!id && !text && !previewFields) {
      previewFields = Object.keys(row)
        .filter(key => /^(?:_?id|template(?:_?(?:id|body|data|text|components))?|body|content|text|components|message_body)$/i.test(key))
        .map(key => key + ' (' + (Array.isArray(row[key]) ? 'array' : typeof row[key]) + ')')
        .join(', ') || 'none recognized';
    }
    templates.push({
      id, name,
      language: fieldText(row.language?.code, row.language, row.language_code, row.languageCode,
        row.template_language, row.templateLanguage, row.lang),
      category: fieldText(row.category, row.template_category, row.templateCategory),
      text,
      samples: previewSamples(row),
      quickReplies: quickReplyIndexes(row),
    });
  }
  const meta = body.data?.pagination ?? body.pagination ?? body.data?.meta ?? body.meta ?? body.data ?? body;
  const pages = Number(meta.total_pages ?? meta.totalPages ?? meta.last_page ?? meta.lastPage);
  const next = meta.has_next_page ?? meta.hasNextPage ?? meta.has_more ?? meta.hasMore;
  const hasNext = typeof next === 'boolean' ? next : pages > 0 ? page < pages : rows.length >= 20;
  const warnings: string[] = [];
  if (previewFields) warnings.push('Missing preview. Template fields in one affected record — ' + previewFields);
  if (skipped.status) warnings.push(skipped.status + ' missing a readable approval status');
  if (skipped.name) warnings.push(skipped.name + ' missing a template name');
  if (skipped.account) warnings.push(skipped.account + ' outside this account or missing a matching ID');
  if (skipped.unapproved) warnings.push(skipped.unapproved + ' without confirmed approval');
  return { templates, page, hasNext, received: rows.length, warnings };
}

type CatalogEntry = { id: string; name: string; language: string; category: string; text: string; samples?: Record<string, string>; quickReplies?: number[] };

async function detailEntry(apiKey: string, item: CatalogEntry, waba: string, page: number): Promise<CatalogEntry | { error: string }> {
  const detail = await fetch('https://api.teleobi.com/api/v1/templates/' + item.id, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'x-api-key': apiKey, Accept: 'application/json' },
  });
  if (!detail.ok) return { error: 'Teleobi template details HTTP ' + detail.status };
  const result = await detail.json();
  const data = result?.data ?? result;
  if (result?.success === false || !data || typeof data !== 'object' || Array.isArray(data)) {
    return { error: 'Teleobi did not return template details.' };
  }
  // Use the verified list metadata when the detail endpoint provides only components.
  const checked = parseTeleobiPage([{
    status: 'APPROVED', name: fieldText(data.template_name, data.templateName, item.name), ...data,
  }], waba, page);
  const entry = checked.templates?.[0];
  if (!entry || (entry.id && entry.id !== item.id) || entry.name !== item.name ||
      (entry.language && item.language && entry.language !== item.language)) {
    return { error: 'Template details changed. Refresh the Teleobi list.' };
  }
  if (!entry.text) return { error: 'No body text found in the Teleobi detail response.' };
  return entry;
}

// Every approved template of the pinned account, with body text, for the local template list.
export async function teleobiApprovedTemplates(): Promise<{ templates: CatalogEntry[]; warnings: string[] } | { error: string }> {
  const apiKey = process.env.WHATSAPP_API_KEY?.trim();
  if (!apiKey) return { error: 'Set WHATSAPP_API_KEY on the FastMessage backend.' };
  const templates: CatalogEntry[] = [];
  const warnings: string[] = [];
  for (let page = 1; page <= 25; page++) {
    const result = await teleobiCatalog(page, account);
    if ('error' in result) return page === 1 ? { error: result.error || 'Teleobi lookup failed' } : { templates, warnings: [...warnings, 'Stopped at page ' + page + ': ' + result.error] };
    warnings.push(...(result.warnings || []));
    for (const item of result.templates || []) {
      if (!item.text && item.id) {
        try {
          const entry = await detailEntry(apiKey, item, account, page);
          if ('error' in entry) warnings.push(item.name + ': ' + entry.error);
          else { item.text = entry.text; item.samples = entry.samples; }
        } catch { warnings.push(item.name + ': details request failed'); }
      }
      if (item.text) templates.push(item);
      else if (!item.id) warnings.push(item.name + ': no body text');
    }
    if (!result.hasNext) break;
  }
  rememberSamples(templates);
  return { templates, warnings };
}

// Samples seen in any catalog read, so the campaign page does not wait on Teleobi each time.
const sampleCache = new Map<string, Record<string, string>>();
export function rememberSamples(items: CatalogEntry[]) {
  for (const t of items) {
    if (t.samples && Object.keys(t.samples).length) sampleCache.set(t.name + ':' + (t.language || 'en'), t.samples);
  }
}

// Sample values for one approved template: cache, then a name search, then the full list.
export async function teleobiTemplateSamples(name: string, language: string): Promise<{ samples: Record<string, string> } | { error: string }> {
  const cached = sampleCache.get(name + ':' + language);
  if (cached) return { samples: cached };
  const apiKey = process.env.WHATSAPP_API_KEY?.trim();
  if (!apiKey) return { error: 'Set WHATSAPP_API_KEY on the FastMessage backend.' };
  let item: CatalogEntry | undefined;
  let page = 1;
  const searched = await teleobiCatalog(1, account, undefined, name);
  if ('templates' in searched) {
    rememberSamples(searched.templates || []);
    item = searched.templates?.find(t => t.name === name && (t.language || 'en') === language);
  }
  for (page = 1; !item && page <= 25; page++) {
    const list = await teleobiCatalog(page, account);
    if (!('templates' in list)) return { error: list.error || 'Teleobi template lookup failed' };
    rememberSamples(list.templates || []);
    item = list.templates?.find(t => t.name === name && (t.language || 'en') === language);
    if (!list.hasNext) break;
  }
  if (!item) return { error: 'Template not found in Teleobi' };
  if (item.samples && Object.keys(item.samples).length) return { samples: item.samples };
  if (!item.id) return { samples: {} };
  const entry = await detailEntry(apiKey, item, account, page);
  const samples = 'error' in entry ? {} : entry.samples || {};
  if (Object.keys(samples).length) sampleCache.set(name + ':' + language, samples);
  return { samples };
}

const account = '6b055e962a2060e0430d3ff6';
export async function teleobiCatalog(page: number, selected?: string, previewId?: string, search?: string) {
  const apiKey = process.env.WHATSAPP_API_KEY?.trim();
  if (!apiKey) return { error: 'Set WHATSAPP_API_KEY on the FastMessage backend.' };
  // The selected FastMessage account must not depend on Teleobi's list order.
  const waba = account;
  if (selected !== undefined && selected !== waba) {
    return { error: 'Only the configured FastMessage WhatsApp account is available.' };
  }
  const url = new URL('https://api.teleobi.com/api/v1/templates');
  url.search = new URLSearchParams({ waba_id: waba, page: String(page), limit: '20' }).toString();
  if (search) url.searchParams.set("search", search);
  const read = () => fetch(url, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'x-api-key': apiKey, Accept: 'application/json' },
  });
  let response = await read();
  // Reading the list sends nothing, so it is safe to repeat while Teleobi's server recovers.
  for (const wait of [1000, 3000]) {
    if (response.status < 500) break;
    await new Promise(resolve => setTimeout(resolve, wait));
    response = await read();
  }
  if (response.status >= 500) {
    return { error: 'Teleobi server is temporarily down (HTTP ' + response.status + ') while reading its template list. Try again in a few minutes.' };
  }
  if (!response.ok) return { error: 'Teleobi HTTP ' + response.status + '. Check API key and WhatsApp account access.' };
  const body = await response.json();
  if (body?.success === false) return { error: 'Teleobi declined the template list request.' };
  const parsed = parseTeleobiPage(body, waba, page);
  if (previewId && parsed.templates) {
    // Only fetch a provider ID returned on this approved page for this account.
    const item = parsed.templates.find(t => t.id === previewId);
    if (!item) return { error: 'Template no longer on this page. Reload the catalog.' };
    if (!item.text) {
      const entry = await detailEntry(apiKey, item, waba, page);
      if ('error' in entry) return entry;
      item.text = entry.text;
      item.samples = entry.samples;
    }
  }
  return { ...parsed, waba };
}

// Select the sender by account, never by workspace order.
export async function resolveSender(key: string): Promise<{from: string} | {error: string}> {
  const response = await fetch('https://api.teleobi.com/api/v1/phone-numbers', {
    headers: { 'x-api-key': key }, redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) return { error: 'Teleobi sender lookup HTTP ' + response.status };
  const result = await response.json();
  const data = result?.data ?? result;
  const numbers = data?.phone_numbers ?? data?.phoneNumbers ?? data?.numbers ?? data;
  if (result?.success !== true || !Array.isArray(numbers)) return { error: 'Cannot verify Teleobi sender list' };
  const matches = numbers.filter(n => {
    const id = n?.waba_id ?? n?.wabaId;
    return (id?._id ?? id?.id ?? id) === account;
  });
  const connected = matches.filter(n => fieldText(n.status).toUpperCase() === 'CONNECTED');
  if (!connected.length) return { error: matches.length ? 'No CONNECTED number for this WABA. Check Teleobi WhatsApp Numbers.' : 'No number matches the configured WABA.' };
  const choices = connected.length === 1 ? connected : connected.filter(n => n.is_primary === true);
  const from = fieldText(choices[0]?.id, choices[0]?._id);
  if (choices.length !== 1 || !/^[a-zA-Z0-9_-]{1,128}$/.test(from)) return { error: 'Cannot identify one sender ID for this WABA' };
  return { from };
}

// In a campaign the template and the sender are the same for everyone, so a good answer is used again for a minute.
const checks = new Map<string, { at: number; value: unknown }>();
async function reuse<T>(on: boolean | undefined, name: string, good: (value: T) => boolean, load: () => Promise<T>): Promise<T> {
  const saved = on ? checks.get(name) : undefined;
  if (saved && Date.now() - saved.at < 60000) return saved.value as T;
  const value = await load();
  if (on && good(value)) checks.set(name, { at: Date.now(), value });
  return value;
}

async function verifyTemplate(name: string, language: string, local: string, needButtons = false): Promise<string | CatalogEntry> {
  const list = await teleobiCatalog(1, account, undefined, name);
  if (!('templates' in list)) return list.error || 'Teleobi template lookup failed';
  const item = list.templates?.find(t => t.name === name && t.language === language);
  if (!item) return 'No approved Teleobi template with this name and language in the configured account';
  const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/\{\{\s*\w+\s*\}\}/g, '{{}}');
  if (!item.text || normalize(item.text) !== normalize(local)) return 'Saved body differs from Teleobi. Check the approved template preview.';
  if (needButtons && !item.quickReplies && item.id) {
    const entry = await detailEntry(process.env.WHATSAPP_API_KEY!.trim(), item, account, 1);
    if (!('error' in entry)) return { ...entry, samples: { ...item.samples, ...entry.samples } };
  }
  return item;
}

function routes() {
  const config = JSON.parse(process.env.WHATSAPP_TEMPLATE_MAP || '{}');
  const result = new Map<string, { url: string; fields: string[]; direct: boolean }>();
  for (const [key, item] of Object.entries<any>(config)) {
    if (!/^[a-z0-9_]+:[a-zA-Z_]+$/.test(key) ||
        !Array.isArray(item.fields) || !item.fields.every((f: any) => SUPPORTED_TEMPLATE_VARIABLES.includes(f))) {
      throw new Error('Invalid template mapping');
    }
    if (item.mode === 'text') {
      if (!process.env.WHATSAPP_API_KEY?.trim() || item.env) throw new Error('Invalid direct API settings');
      result.set(key, { url: 'https://api.teleobi.com/api/v1/messages/send', fields: item.fields, direct: true });
      continue;
    }
    if (item.mode !== undefined || typeof item.env !== 'string' ||
        !/^WHATSAPP_WEBHOOK_URL(_[A-Z0-9_]+)?$/.test(item.env)) throw new Error('Invalid webhook');
    const url = new URL(process.env[item.env] || '');
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid endpoint');
    result.set(key, { url: url.href, fields: item.fields, direct: false });
  }
  return result;
}

export function checkTeleobi() {
  try {
    if (process.env.WHATSAPP_ENABLED === 'true' && (routes().size || process.env.WHATSAPP_API_KEY?.trim())) {
      return { ok: true, message: 'Teleobi configuration valid locally. No request sent.' };
    }
  } catch { /* never return URL parsing errors */ }
  return { ok: false, message: 'Check Teleobi enable flag, template map, API key or webhook settings.' };
}

// Templates WhatsApp has told us have no header, so a leftover image link is not sent with them again.
const headerless = new Set<string>();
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
  let from: string | undefined;
  let approved: CatalogEntry | undefined;
  const flowKeyword = context.fields.teleobi_flow_keyword?.trim();
  if (context.fields.teleobi_flow_id?.trim() && !flowKeyword) {
    return fail('Chosen Teleobi flow is not in the saved list. Save it with its name, then create the campaign again.');
  }
  const template = !route;
  const name = payload.templateName || '';
  const language = payload.languageCode || 'en';
  if (!route) {
    const key = process.env.WHATSAPP_API_KEY?.trim();
    if (!key || !/^[a-z0-9_]+$/.test(name) || !/^[a-zA-Z_]+$/.test(language)) return fail('Check Teleobi API key, template name and language');
    let fields = Array.from(context.templateBody.matchAll(/\{\{\s*(\w+)\s*\}\}/g), m => m[1].toLowerCase());
    const slots = positionalPlaceholders(context.templateBody);
    if (slots.length) {
      // Teleobi templates synced as-is keep {{1}}…{{n}}; values go in number order.
      if (fields.some(f => !/^\d+$/.test(f)) || slots.some((s, i) => s !== String(i + 1))) {
        return fail('Use {{1}}…{{n}} in order without gaps, and do not mix them with named fields');
      }
      fields = slots;
    } else if (fields.some(f => !SUPPORTED_TEMPLATE_VARIABLES.some(v => v === f))) {
      return fail('Map template placeholders to supported student fields');
    }
    try {
      const checked = await reuse(context.reuseChecks, JSON.stringify([key, account, name, language, context.templateBody, !!flowKeyword]),
        (v) => typeof v !== 'string', () => verifyTemplate(name, language, context.templateBody, !!flowKeyword));
      if (typeof checked === 'string') return fail(checked);
      approved = checked;
    } catch { return fail('Teleobi sender or template lookup failed before sending'); }
    route = { url: 'https://api.teleobi.com/api/v1/messages/send', fields, direct: true };
  }
  const required = extractTemplateVariables(context.templateBody);
  if (required.some(f => !route.fields.includes(f)) || route.fields.some(f => !required.includes(f))) {
    return fail('Template fields differ from Teleobi mapping');
  }
  const values: Record<string, string | null | undefined> = { ...context.fields, mobile: phone };
  // Optional media header link. Teleobi reads it from "header_media" (its own 400 error names this field).
  const headerUrl = values.header_url?.trim();
  if (headerUrl && !/^https:\/\/[^\s]+$/i.test(headerUrl)) return fail('Header media link must be a public https:// URL');
  const header: Record<string, unknown> = template && headerUrl ? { header_media: headerUrl } : {};
  const variables = route.fields.map(f => values[f]?.trim());
  if (variables.some(v => !v)) return fail('Missing Teleobi template value');
  if (approved && flowKeyword) {
    // Teleobi's documented "components" list (Meta's format) can give each quick-reply button a hidden payload.
    // It replaces the simple fields, so the header and body values must be repeated in it.
    if (!approved.quickReplies) return fail('This template has no quick-reply button to connect the flow to. Use the default Button flow.');
    // Teleobi's template data does not always name the header type; a supplied link means there is one.
    const saved = values.header_format?.trim().toLowerCase() || '';
    const format = approved.samples?.header_format?.toLowerCase() ||
      (headerUrl && !headerless.has(name + ':' + language) ? (['image', 'video', 'document'].includes(saved) ? saved : 'image') : '');
    if (format && !headerUrl) return fail('Add the header ' + format + ' link');
    const remote = Array.from(approved.text.matchAll(/\{\{\s*(\w+)\s*\}\}/g), m => m[1])
      .filter((v, i, all) => all.indexOf(v) === i);
    header.components = [
      ...(format ? [{ type: 'header', parameters: [{ type: format, [format]: { link: headerUrl } }] }] : []),
      ...(variables.length ? [{ type: 'body', parameters: variables.map((text, i) => ({
        type: 'text', ...(remote[i] && !/^\d+$/.test(remote[i]) ? { parameter_name: remote[i] } : {}), text })) }] : []),
      ...approved.quickReplies.map(index => ({ type: 'button', sub_type: 'quick_reply', index: String(index),
        parameters: [{ type: 'payload', payload: flowKeyword }] })),
    ];
  }
  const named = Object.fromEntries(route.fields.map((f,i) => [f, variables[i]]));
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (route.direct && !template) {
    const age = Date.now() - Date.parse(context.manualReplyAt || '');
    if (!Number.isFinite(age) || age < 0 || age >= 86400000) {
      return fail('Text requires one manual recipient and a verified inbound message within 24 hours');
    }
    if (!payload.textBody.trim() || payload.textBody.length > 4096 || payload.textBody.includes('{{')) {
      return fail('Invalid or incomplete reply text');
    }
  }
  if (route.direct) headers['x-api-key'] = process.env.WHATSAPP_API_KEY!.trim();
  if (route.direct) {
    try {
      const sender = await reuse(context.reuseChecks, 'sender ' + account + headers['x-api-key'], (v) => !('error' in v), () => resolveSender(headers['x-api-key']));
      if ('error' in sender) return fail(sender.error);
      from = sender.from;
    } catch { return fail('Teleobi sender lookup failed before sending'); }
  }
  const body = template ? { from, to: phone, template: name, language, variables, ...header } : route.direct ? { from, to: phone, type: 'text', text: payload.textBody } : {
    phone, mobile: phone, phoneNumber: '+' + phone, eventId: context.eventId,
    templateName: payload.templateName, languageCode: payload.languageCode || 'en',
    studentName: named.student_name, courseName: named.course, customMessage: named.custom_message,
    ...named, variables,
  };
  try {
    const post = (content: unknown) => fetch(route.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers,
      body: JSON.stringify(content),
    });
    let response = await post(body);
    let text = await response.text();
    // WhatsApp refused the message because this template has no header: nothing was sent, so send it once without one.
    const parts = header.components as Array<{ type: string }> | undefined;
    if (!response.ok && parts?.[0]?.type === 'header' && /does not contain title component/i.test(text)) {
      headerless.add(name + ':' + language);
      response = await post({ ...body, header_media: undefined, components: parts.slice(1) });
      text = await response.text();
    }
    if (!response.ok) {
      // Keep only Teleobi's structured reason (never raw body text) so admins can act on it.
      let error: any;
      try { error = JSON.parse(text); } catch { /* not JSON */ }
      const reason = fieldText(error?.message, error?.error?.message, error?.error, error?.data?.error_message,
        error?.data?.error?.message, error?.errors?.[0]?.message, error?.errors?.[0]).slice(0, 300);
      const missing = /expected (IMAGE|VIDEO|DOCUMENT), received/i.exec(reason)?.[1].toLowerCase();
      return {
        ...fail((missing ? 'This template needs a header ' + missing + '. Add it in Step 4 of a new campaign. ' : '') +
          'Teleobi HTTP ' + response.status + (reason ? ': ' + reason : '')),
        rawResponse: { provider: 'Teleobi', httpStatus: response.status, ...(reason ? { reason } : {}) },
      };
    }
    if (/parameter of type text is missing text value/i.test(text)) return fail('Teleobi rejected template values');
    let data;
    try { data = JSON.parse(text); } catch { /* plain text acknowledgement */ }
    if (data?.error || data?.success === false || data?.ok === false ||
        /^(failed|failure|error|rejected)$/i.test(data?.status || text.trim())) {
      return fail('Teleobi rejected request');
    }
    if (route.direct) {
      const status = data?.data?.delivery_status;
      const id = data?.data?.wa_message_id || data?.data?.id;
      // Teleobi may name the receiver by a WhatsApp user ID (IN.1770…) instead of the number; only a number can be compared.
      const receiver = fieldText(String(data?.data?.recipient_number ?? ''));
      const sentTo = /^\+?[\d\s()-]{10,20}$/.test(receiver) ? receiver : '';
      // Shown in the campaign audit log, so an admin can see which keyword went out behind the button.
      const keywordLog = template ? { buttonKeyword: header.components ? flowKeyword : 'none (default Button flow)' } : {};
      // message_type is not checked: Teleobi may label a template sent with components differently, and calling
      // a delivered message failed invites a duplicate send.
      if (data?.success !== true || typeof id !== 'string' || !id.trim() ||
          !['queued', 'pending', 'accepted', 'sent', 'delivered', 'read'].includes(status) ||
          (sentTo && normalizeMobile(sentTo) !== phone)) {
        // Keep Teleobi's own reason so admins can act on it (e.g. number not on WhatsApp).
        const reason = fieldText(data?.message, data?.error?.message, data?.error, data?.data?.error_message,
          data?.data?.error?.message, data?.data?.failure_reason, data?.data?.reason);
        const detail = [status && 'status ' + status, reason].filter(Boolean).join(': ').slice(0, 300);
        return {
          ...fail('Teleobi did not confirm acceptance' + (detail ? ' (' + detail + ')' : '') + '. Check provider before retrying.'),
          rawResponse: { ...keywordLog, provider: 'Teleobi', httpStatus: response.status, body: data ?? text.slice(0, 1000) },
        };
      }
      return {
        success: true, providerMessageId: id, delivered: status === 'delivered' || status === 'read',
        rawResponse: { ...keywordLog, provider: 'Teleobi', httpStatus: response.status, deliveryStatus: status },
      };
    }
    return { success: true, rawResponse: { provider: 'Teleobi', httpStatus: response.status } };
  } catch {
    return fail('Teleobi outcome unknown. Check provider before retrying.');
  }
}

// Free-text reply inside WhatsApp's 24-hour window (used by button auto-replies right after a click).
export async function sendTeleobiText(mobile: string, text: string): Promise<SendMessageResult> {
  const fail = (errorMessage: string) => ({ success: false, errorMessage, isTemporaryError: false });
  if (process.env.WHATSAPP_ENABLED !== 'true') return fail('Teleobi disabled');
  const key = process.env.WHATSAPP_API_KEY?.trim();
  if (!key) return fail('Teleobi API key missing');
  const phone = normalizeMobile(mobile);
  if (!/^91[6-9]\d{9}$/.test(phone)) return fail('Invalid Indian mobile');
  if (!text.trim() || text.length > 4096 || text.includes('{{')) return fail('Invalid or incomplete reply text');
  try {
    const sender = await resolveSender(key);
    if ('error' in sender) return fail(sender.error);
    const response = await fetch('https://api.teleobi.com/api/v1/messages/send', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-api-key': key },
      body: JSON.stringify({ from: sender.from, to: phone, type: 'text', text }),
    });
    const raw = await response.text();
    let data: any;
    try { data = JSON.parse(raw); } catch { /* not JSON */ }
    const reason = fieldText(data?.message, data?.error?.message, data?.error, data?.data?.error_message).slice(0, 300);
    const id = fieldText(data?.data?.wa_message_id, data?.data?.id);
    if (!response.ok || data?.success !== true || !id) {
      return fail('Teleobi ' + (response.ok ? 'did not accept the reply' : 'HTTP ' + response.status) + (reason ? ': ' + reason : ''));
    }
    return { success: true, providerMessageId: id, rawResponse: { provider: 'Teleobi', httpStatus: response.status } };
  } catch {
    return fail('Teleobi outcome unknown');
  }
}

// Teleobi's public docs do not list a flows endpoint, so try the likely paths and keep the first that answers.
const FLOW_PATHS = ['flows', 'flow-builder', 'flow-builder/whatsapp', 'automation-builder', 'automation_builder', 'automation-flows', 'automations'];
let flowPath: string | null = null;
let flowMiss: { at: number; error: string } | null = null;
export async function teleobiFlows(): Promise<{ flows: Array<{ id: string; name: string; status: string }>; path: string } | { error: string }> {
  const key = process.env.WHATSAPP_API_KEY?.trim();
  if (!key) return { error: 'Teleobi API key missing' };
  // Do not probe Teleobi on every page load once every path has failed; retry after an hour.
  if (!flowPath && flowMiss && Date.now() - flowMiss.at < 3600000) return { error: flowMiss.error };
  const tried: string[] = [];
  for (const path of flowPath ? [flowPath] : FLOW_PATHS) {
    try {
      const url = new URL('https://api.teleobi.com/api/v1/' + path);
      url.searchParams.set('waba_id', account);
      url.searchParams.set('limit', '100');
      const response = await fetch(url, { headers: { 'x-api-key': key, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(12000) });
      tried.push(path + ' ' + response.status);
      if (!response.ok) continue;
      const body: any = await response.json().catch(() => null);
      const rows = catalogRows(body);
      if (!Array.isArray(rows)) continue;
      const flows = rows.map((r: any) => ({
        id: fieldText(r?._id, r?.id, r?.flow_id, typeof r?.id === 'number' ? String(r.id) : ''),
        name: fieldText(r?.name, r?.title, r?.flow_name),
        status: fieldText(r?.status, r?.publish_status, r?.publishStatus, r?.state),
      })).filter(f => /^[a-zA-Z0-9_-]{1,64}$/.test(f.id) && f.name);
      flowPath = path;
      return { flows, path };
    } catch { tried.push(path + ' error'); }
  }
  const error = 'Teleobi API did not list flows (' + tried.join(', ') + ').';
  flowMiss = { at: Date.now(), error };
  return { error };
}

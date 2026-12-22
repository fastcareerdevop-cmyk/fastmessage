import { normalizeMobile } from '../utils/validators.js';

// Read-only look at what Teleobi stores for template buttons and for the last messages of one test number.
// Used to learn how Teleobi links a button to a flow, since its API docs do not say.
const API = 'https://api.teleobi.com/api/v1/';
const WABA = '6b055e962a2060e0430d3ff6';
const SECRET = /token|secret|api_?key|password|authorization|cookie/i;
const LINK = /flow|automation|payload|postback|keyword|trigger|chatbot|bot_|button|interactive|context|reply/i;

export function trim(value: any, depth = 0): any {
  if (typeof value === 'string') return value.length > 200 ? value.slice(0, 200) + '…' : value;
  if (!value || typeof value !== 'object') return value;
  if (depth > 7) return '…';
  if (Array.isArray(value)) return value.slice(0, 12).map(v => trim(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET.test(k) ? '[hidden]' : trim(v, depth + 1)]));
}

// Every field whose name suggests a link between a button and a flow, with its path.
export function linkFields(value: any, path = '', out: Record<string, unknown> = {}, depth = 0): Record<string, unknown> {
  if (!value || typeof value !== 'object' || depth > 8) return out;
  for (const [key, child] of Object.entries(value)) {
    const at = path ? path + '.' + key : key;
    if (SECRET.test(key) || child == null || child === '') continue;
    if (!Array.isArray(value) && LINK.test(key)) out[at] = trim(child);
    else linkFields(child, at, out, depth + 1);
  }
  return out;
}

export function rowsOf(body: any): any[] {
  for (const v of [body, body?.data, body?.data?.data, body?.data?.templates, body?.data?.contacts, body?.data?.messages,
    body?.data?.items, body?.data?.docs, body?.templates, body?.contacts, body?.messages, body?.items]) if (Array.isArray(v)) return v;
  return [];
}

export async function checkTeleobiButtons(mobile: string) {
  const key = process.env.WHATSAPP_API_KEY?.trim();
  if (!key) return { error: 'Teleobi API key missing' };
  const phone = normalizeMobile(mobile);
  if (!/^91[6-9]\d{9}$/.test(phone)) return { error: 'Enter a valid Indian mobile number' };
  const problems: string[] = [];
  const get = async (path: string) => {
    const label = path.split('?')[0].replace(/[a-f0-9]{24}/g, ':id');
    try {
      const response = await fetch(API + path, { headers: { 'x-api-key': key, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) { problems.push(label + ' HTTP ' + response.status); return null; }
      return await response.json() as any;
    } catch { problems.push(label + ' failed'); return null; }
  };
  const idOf = (row: any) => String(row?._id ?? row?.id ?? '');

  const templateCheck = async () => {
    const pages = await Promise.all([1, 2, 3, 4, 5].map(p => get('templates?waba_id=' + WABA + '&page=' + p + '&limit=20')));
    const seen = new Set<string>();
    const rows = pages.flatMap(rowsOf).filter(r => /quick_reply/i.test(JSON.stringify(r)) && !seen.has(idOf(r)) && seen.add(idOf(r)));
    const details = await Promise.all(rows.slice(0, 12).map(r => /^[A-Za-z0-9_-]+$/.test(idOf(r)) ? get('templates/' + idOf(r)) : null));
    return rows.slice(0, 12).map((row, i) => {
      const detail = details[i]?.data ?? details[i] ?? row;
      return { name: row.name ?? row.template_name, fields: Object.keys(detail), links: linkFields(detail) };
    });
  };
  const messageCheck = async () => {
    const contacts = rowsOf(await get('contacts?search=' + phone.slice(-10) + '&page=1&limit=20'));
    const contact = contacts.find(c => normalizeMobile(String(c?.phone_number ?? c?.phone ?? c?.mobile ?? '')) === phone);
    if (!contact || !/^[A-Za-z0-9_-]+$/.test(idOf(contact))) return { contactFound: false, messages: [] };
    const messages = rowsOf(await get('messages?contact_id=' + idOf(contact) + '&page=1&limit=12'));
    return { contactFound: true, messages: messages.map(m => trim(m)) };
  };
  const [templates, chat] = await Promise.all([templateCheck(), messageCheck()]);
  return { templates, chat, problems };
}

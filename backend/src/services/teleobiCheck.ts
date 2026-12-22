import { normalizeMobile } from '../utils/validators.js';

// Read-only look at what Teleobi received from one test number. Its templates store only a button's type and text,
// with no flow link, so the button tap itself is what a flow start has to be built on.
const API = 'https://api.teleobi.com/api/v1/';
const WABA = '6b055e962a2060e0430d3ff6';
const SECRET = /token|secret|api_?key|password|authorization|cookie/i;

export function trim(value: any, depth = 0): any {
  if (typeof value === 'string') return value.length > 200 ? value.slice(0, 200) + '…' : value;
  if (!value || typeof value !== 'object') return value;
  if (depth > 7) return '…';
  if (Array.isArray(value)) return value.slice(0, 12).map(v => trim(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET.test(k) ? '[hidden]' : trim(v, depth + 1)]));
}

// The structure of a reply without its values, so an unexpected format can be recognised without exposing data.
export function shape(value: any, depth = 0): any {
  if (Array.isArray(value)) return { items: value.length, ...(value.length && depth < 6 ? { first: shape(value[0], depth + 1) } : {}) };
  if (!value || typeof value !== 'object') return value === null ? 'null' : typeof value;
  if (depth > 5) return 'object';
  return Object.fromEntries(Object.entries(value).slice(0, 40).map(([k, v]) =>
    [/^[A-Za-z_]\w*$/.test(k) ? k : '<key>', SECRET.test(k) ? '[hidden]' : shape(v, depth + 1)]));
}

// Message rows wherever they sit: a plain list, grouped by day, or keyed by date.
export function messageRows(value: any, depth = 0): any[] {
  if (!value || typeof value !== 'object' || depth > 6) return [];
  if (!Array.isArray(value) && ['wa_message_id', 'message_type', 'direction', 'message_content', 'delivery_status', 'sender']
    .some(k => k in value)) return [value];
  return Object.values(value).flatMap(v => messageRows(v, depth + 1));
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

  const phoneOf = (row: any) => normalizeMobile(String(row?.phone_number ?? row?.phone ?? row?.mobile ?? row?.wa_id ?? ''));
  const safeId = (id: unknown) => typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id);
  const search = phone.slice(-10);
  const [contactBody, chatBody, numberBody] = await Promise.all([
    get('contacts?search=' + search + '&page=1&limit=20'), get('chat?search=' + search + '&page=1&limit=20'), get('phone-numbers')]);

  // Only rows that carry the asked number are used; other people's rows are never returned.
  const contacts = rowsOf(contactBody).filter(c => phoneOf(c) === phone);
  const chats = rowsOf(chatBody).filter(c => phoneOf(c) === phone || phoneOf(c?.contact) === phone || phoneOf(c?.contact_id) === phone);
  const contactIds = [...new Set([...contacts.map(idOf),
    ...chats.flatMap(c => [idOf(c?.contact), typeof c?.contact_id === 'string' ? c.contact_id : idOf(c?.contact_id)])])]
    .filter(safeId).slice(0, 3);
  const senders = rowsOf(numberBody).filter(n => idOf(n?.waba_id) === WABA || n?.waba_id === WABA || n?.wabaId === WABA);
  const numberIds = [...new Set(senders.flatMap(n => [idOf(n), n?.phone_number_id, n?.whatsapp_phone_number_id]))].filter(safeId).slice(0, 3);

  const tries = contactIds.flatMap((id, c) => ['', ...numberIds.map(n => '&whatsapp_phone_number_id=' + n)].map((extra, n) =>
    ({ label: 'contact ' + (c + 1) + (extra ? ', sender ' + n : ''), path: 'messages?contact_id=' + id + extra + '&page=1&limit=20' })));
  const answers = await Promise.all(tries.map(async t => ({ ...t, body: await get(t.path) })));
  const time = (m: any) => Date.parse(m?.created_at ?? m?.createdAt ?? m?.timestamp ?? '') || 0;
  const seen = new Set<string>();
  const messages = answers.flatMap(a => messageRows(a.body?.data ?? a.body))
    .filter(m => { const id = idOf(m); if (id && seen.has(id)) return false; seen.add(id); return true; })
    .sort((x, y) => time(y) - time(x)).slice(0, 12);
  return {
    contactsFound: contacts.length, chatsFound: chats.length, sendersFound: senders.length,
    messages: messages.map(m => trim(m)),
    // Structure only, to tell an empty chat from a format this check does not know.
    replies: { ...Object.fromEntries(answers.map(a => [a.label, shape(a.body)])),
      ...(chats.length ? { chatRow: shape(chats[0]) } : { chatList: shape(chatBody) }), numbers: shape(numberBody) },
    problems,
  };
}

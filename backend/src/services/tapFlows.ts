import { getPrisma } from '../config/db.js';
import { normalizeMobile, renderTemplateText } from '../utils/validators.js';
import { getDecryptedSettings } from './settingsService.js';
import { ensureTable } from './buttonReplies.js';
import { rowsOf } from './teleobiCheck.js';
import { resolveSender, sendTeleobiMessage } from './teleobi.js';

// Teleobi starts a flow only for typed keywords, not for a tap on a button of a template sent through its API,
// and has no API to start one. So this reads the taps from Teleobi's chat history and sends a stored copy of the
// flow chosen for that campaign. A flow is copied once from a chat in which Teleobi ran it.

const API = 'https://api.teleobi.com/api/v1/';
const MAX_TAP_AGE = 3 * 3600 * 1000;
const BEFORE_COPY = 30 * 60 * 1000; // WhatsApp lets a button be tapped once, so a tap just before copying still counts
const TELEOBI_HEAD_START = 8000; // leave time for Teleobi to answer the tap itself
const MAX_REPLIES_PER_DAY = 20;

export type FlowMessage =
  | { type: 'text'; text: string }
  | { type: 'buttons'; text: string; buttons: Array<{ id: string; title: string }> }
  | { type: 'image' | 'video' | 'document' | 'audio'; media_url: string; caption?: string };
export interface FlowCopy { flowId: string; name: string; messages: FlowMessage[]; savedAt: string }

const time = (m: any) => Date.parse(m?.createdAt ?? m?.created_at ?? '') || 0;

// Teleobi groups messages by day and sender; return them flat, oldest first.
export function flatMessages(body: any): any[] {
  const out = new Map<string, any>();
  const walk = (node: any, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 7) return;
    if (!Array.isArray(node) && typeof node.direction === 'string' && node.id) { out.set(String(node.id), node); return; }
    for (const v of Object.values(node)) walk(v, depth + 1);
  };
  walk(body, 0);
  return [...out.values()].sort((a, b) => time(a) - time(b));
}

const buttonId = (m: any): string => String(m?.interactiveData?.button_reply?.id ?? m?.metadata?.button?.payload ?? '');

function toFlowMessage(m: any, contactName: string): FlowMessage | null {
  // The copy goes to other students, so the name of the person it was copied from must not stay in it.
  const personal = (s: unknown) => {
    const text = String(s ?? '').trim();
    return contactName.length > 2 ? text.split(contactName).join('{{student_name}}') : text;
  };
  const type = String(m.messageType || '');
  if (type === 'text' && m.content) return { type: 'text', text: personal(m.content) };
  if (type === 'interactive' && !m.fileUrl && m.interactiveData?.interactiveType === 'button') {
    const buttons = (m.interactiveData.buttons || []).map((b: any) => ({ id: String(b?.id ?? ''), title: String(b?.title ?? '') }));
    // Teleobi's own button IDs are kept, because they are what its flow continues from.
    if (m.content && buttons.length >= 1 && buttons.length <= 3 && buttons.every((b: any) => b.id && b.title && b.title.length <= 20)) {
      return { type: 'buttons', text: personal(m.content), buttons };
    }
  }
  if (/^(image|video|document|audio)$/.test(type) && /^https:\/\//.test(String(m.fileUrl || ''))) {
    return { type: type as 'image', media_url: m.fileUrl, ...(m.content ? { caption: personal(m.content) } : {}) };
  }
  return null;
}

// The newest complete start of a flow in a chat: what Teleobi sent after the message that started it, up to the
// next message from the student. Runs that continue after a tap on the flow's own button are not a start.
export function extractFlow(messages: any[], flowId: string): { name: string; messages: FlowMessage[]; unsupported: string[] } | null {
  const mine = (m: any) => m.direction !== 'inbound' && m.sent_via?.kind === 'bot_flow' && String(m.sent_via.ref_id) === flowId;
  for (let i = messages.length - 1; i >= 0; i--) {
    const trigger = messages[i];
    if (trigger.direction !== 'inbound' || /___/.test(buttonId(trigger))) continue;
    const end = messages.findIndex((m, j) => j > i && m.direction === 'inbound');
    const run = messages.slice(i + 1, end < 0 ? undefined : end).filter(mine);
    if (!run.length) continue;
    const converted = run.map(m => toFlowMessage(m, String(trigger.sender?.name || '').trim()));
    return {
      name: String(run[0].sent_via.ref_name || ''),
      messages: converted.filter((m): m is FlowMessage => !!m),
      unsupported: run.filter((_, j) => !converted[j]).map(m => String(m.messageType || 'unknown')),
    };
  }
  return null;
}

export interface Tap { id: string; at: Date; button: string; payload: string; sentIds: string[]; answered: boolean }

// Taps on template buttons, with the IDs of the message whose button was tapped.
export function readTaps(messages: any[]): Tap[] {
  return messages.filter(m => m.direction === 'inbound' && m.messageType === 'button' && m.reply_message_id && m.wa_message_id)
    .map(m => {
      const sent = messages.find(o => o.direction !== 'inbound' && o.wa_message_id === m.reply_message_id);
      const next = messages.find(o => o.direction === 'inbound' && time(o) > time(m));
      return {
        id: String(m.wa_message_id), at: new Date(time(m)),
        button: String(m.interactiveData?.button_reply?.title ?? m.metadata?.button?.text ?? m.content ?? '').slice(0, 200),
        payload: buttonId(m).slice(0, 200),
        sentIds: [String(m.reply_message_id), ...(sent ? [String(sent.id)] : [])],
        // Teleobi ran a flow itself between this tap and the student's next message.
        answered: messages.some(o => o.direction !== 'inbound' && o.sent_via?.kind === 'bot_flow' &&
          time(o) >= time(m) && (!next || time(o) < time(next))),
      };
    });
}

async function read(path: string): Promise<any> {
  const key = process.env.WHATSAPP_API_KEY?.trim();
  if (!key) throw new Error('Teleobi API key missing');
  const response = await fetch(API + path, {
    headers: { 'x-api-key': key, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Teleobi ' + path.split('?')[0] + ' HTTP ' + response.status);
  return response.json();
}

let sender: { from: string; at: number } | null = null;
async function senderId(): Promise<string> {
  if (sender && Date.now() - sender.at < 3600000) return sender.from;
  const found = await resolveSender(process.env.WHATSAPP_API_KEY?.trim() || '');
  if ('error' in found) throw new Error(found.error);
  sender = { from: found.from, at: Date.now() };
  return found.from;
}

const safeId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id);

async function chatMessages(contactId: string, pages = 1): Promise<any[]> {
  const from = await senderId();
  const bodies: any[] = [];
  for (let page = 1; page <= pages; page++) {
    const body = await read('messages?contact_id=' + contactId + '&whatsapp_phone_number_id=' + from + '&page=' + page + '&limit=20');
    bodies.push(body?.messages ?? body?.data);
    if (!body?.pagination?.hasMore) break;
  }
  return flatMessages(bodies);
}

const PREFIX = 'flow_copy:';
export async function getFlowCopies(): Promise<FlowCopy[]> {
  await ensureTable();
  const rows = await getPrisma().$queryRawUnsafe<Array<{ value: any }>>('SELECT value FROM app_kv WHERE key LIKE $1', PREFIX + '%');
  return rows.map(r => r.value).filter(v => v?.flowId && Array.isArray(v.messages) && v.messages.length);
}

export async function copyFlow(flowId: string, mobile: string): Promise<{ copy: FlowCopy } | { error: string }> {
  const phone = normalizeMobile(mobile);
  if (!/^91[6-9]\d{9}$/.test(phone)) return { error: 'Enter a valid Indian mobile number' };
  const chats = rowsOf(await read('chat?search=' + phone.slice(-10) + '&page=1&limit=20'));
  const contact = chats.map(c => c?.contact).find(c => normalizeMobile(String(c?.phone_number ?? c?.number ?? '')) === phone);
  if (!safeId(contact?.id)) return { error: 'No Teleobi chat found for this number' };
  const messages = await chatMessages(contact.id, 5);
  const found = extractFlow(messages, flowId);
  if (!found) {
    const seen = [...new Set(messages.filter(m => m.sent_via?.kind === 'bot_flow').map(m => m.sent_via.ref_name + ' (ID ' + m.sent_via.ref_id + ')'))];
    return { error: 'This flow has not run in that chat recently. Type its keyword on WhatsApp from this number, wait for the messages, then copy again.' +
      (seen.length ? ' Flows found there: ' + seen.join(', ') : '') };
  }
  if (found.unsupported.length) {
    return { error: 'This flow has a message type that cannot be copied yet: ' + [...new Set(found.unsupported)].join(', ') };
  }
  const copy: FlowCopy = { flowId, name: found.name, messages: found.messages, savedAt: new Date().toISOString() };
  await ensureTable();
  await getPrisma().$executeRawUnsafe(
    'INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()',
    PREFIX + flowId, JSON.stringify(copy));
  active = null;
  seen.clear(); // look again at chats passed over while this flow had no copy
  return { copy };
}

export async function removeFlowCopy(flowId: string) {
  await ensureTable();
  await getPrisma().$executeRawUnsafe('DELETE FROM app_kv WHERE key = $1', PREFIX + flowId);
  active = null;
}

// True for the one caller that may answer this tap, across restarts and parallel servers.
async function claim(tapId: string): Promise<boolean> {
  return await getPrisma().$executeRawUnsafe(
    "INSERT INTO app_kv (key, value, updated_at) VALUES ($1, '{}'::jsonb, NOW()) ON CONFLICT (key) DO NOTHING", 'tap:' + tapId) === 1;
}

// Campaigns of the last 14 days that chose a copied flow. Kept for a minute to spare the database.
let active: { at: number; flows: Map<string, FlowCopy> } | null = null;
async function activeCampaigns(fresh = false): Promise<Map<string, FlowCopy>> {
  if (!fresh && active && Date.now() - active.at < 60000) return active.flows;
  const flows = new Map<string, FlowCopy>();
  const copies = new Map((await getFlowCopies()).map(c => [c.flowId, c]));
  if (copies.size) {
    const campaigns = await getPrisma().campaign.findMany({
      where: { channel: 'whatsapp', createdAt: { gte: new Date(Date.now() - 14 * 86400000) } }, select: { id: true, filterCriteria: true } });
    for (const c of campaigns) {
      const copy = copies.get(String((c.filterCriteria as any)?.teleobiFlowId || ''));
      if (copy) flows.set(c.id, copy);
    }
  }
  active = { at: Date.now(), flows };
  return flows;
}

async function answer(tap: Tap, campaigns: Map<string, FlowCopy>) {
  const prisma = getPrisma();
  const recipient = await prisma.campaignRecipient.findFirst({
    where: { providerMessageId: { in: tap.sentIds }, campaignId: { in: [...campaigns.keys()] } } });
  if (!recipient?.mobile) return;
  const flow = campaigns.get(recipient.campaignId)!;
  // Taps from well before the flow was copied are old tests or already handled by staff.
  if (tap.at.getTime() < Date.parse(flow.savedAt) - BEFORE_COPY || !(await claim(tap.id))) return;
  const log = (eventType: string, response: Record<string, unknown>) => prisma.campaignLog.create({
    data: { campaignId: recipient.campaignId, recipientId: recipient.id, eventType, response: response as any } });
  const recorded = await prisma.campaignLog.findFirst({
    where: { eventType: 'button_click', response: { path: ['messageId'], equals: tap.id } }, select: { id: true } });
  if (!recorded) {
    await log('button_click', { button: tap.button, payload: tap.payload, messageId: tap.id, at: tap.at.toISOString(), matchedBy: 'message' });
  }
  if (tap.answered) return;
  const base = { button: tap.button, replyType: 'flow', flowName: flow.name };
  const sentToday = await prisma.campaignLog.count({ where: {
    recipient: { mobile: recipient.mobile }, eventType: 'auto_reply', createdAt: { gte: new Date(Date.now() - 86400000) } } });
  if (sentToday >= MAX_REPLIES_PER_DAY) return log('auto_reply', { ...base, success: false, error: 'Daily auto-reply limit reached' });
  const prefs = await prisma.recipientPreference.findMany({ where: { OR: [
    { contactKey: recipient.contactKey }, ...(recipient.studentId ? [{ studentId: recipient.studentId }] : [])] } });
  if (prefs.some(p => p.whatsappOptOut)) return log('auto_reply', { ...base, success: false, error: 'Student opted out' });

  const fill = (text: string) => renderTemplateText(text, recipient);
  let sent = 0, last = '', error = '';
  for (const m of flow.messages) {
    const message = m.type === 'text' || m.type === 'buttons' ? { ...m, text: fill(m.text) }
      : { ...m, ...(m.caption ? { caption: fill(m.caption) } : {}) };
    const result = await sendTeleobiMessage(recipient.mobile, message);
    if (!result.success) { error = result.errorMessage || 'Send failed'; break; }
    sent++; last = result.providerMessageId || '';
    await new Promise(resolve => setTimeout(resolve, 800)); // keep WhatsApp's order
  }
  await log('auto_reply', { ...base, success: !error, sent, total: flow.messages.length, providerMessageId: last || null, error: error || null });
}

const seen = new Map<string, string>(); // contact → last message already handled
const status = { lastCheck: null as string | null, error: null as string | null };
export const tapWatcherStatus = () => ({ ...status });

export async function pollTaps() {
  if (process.env.WHATSAPP_ENABLED !== 'true' || !process.env.WHATSAPP_API_KEY?.trim()) return;
  if (!(await activeCampaigns()).size) return;
  if ((await getDecryptedSettings()).whatsappProvider !== 'webhook') return;
  const oldest = Date.now() - MAX_TAP_AGE;
  const rows: any[] = [];
  for (let page = 1; page <= 3; page++) {
    const found = rowsOf(await read('chat?page=' + page + '&limit=50'));
    rows.push(...found);
    // Newest chats come first; stop once a page holds nothing new.
    if (!found.some(r => time(r?.lastMessage) >= oldest && seen.get(r?.contact?.id) !== r?.lastMessage?.id)) break;
  }
  const waiting = rows.filter(r => safeId(r?.contact?.id) && r.lastMessage?.id && (r.lastMessage.direction === 'inbound' || r.lastMessage.fromMe === false) &&
    time(r.lastMessage) >= oldest && Date.now() - time(r.lastMessage) >= TELEOBI_HEAD_START &&
    seen.get(r.contact.id) !== r.lastMessage.id).slice(0, 12);
  // Read again before answering, so a campaign sent moments ago is included.
  const campaigns = waiting.length ? await activeCampaigns(true) : new Map<string, FlowCopy>();
  const work = async () => {
    for (let row = waiting.shift(); row; row = waiting.shift()) {
      const taps = readTaps(await chatMessages(row.contact.id)).filter(t => t.at.getTime() >= oldest);
      for (const tap of taps) await answer(tap, campaigns);
      seen.set(row.contact.id, row.lastMessage.id);
    }
  };
  await Promise.all([work(), work(), work()]);
  if (seen.size > 5000) seen.clear(); // claims in the database still prevent a second answer
  status.lastCheck = new Date().toISOString();
}

let timer: NodeJS.Timeout | null = null;
let stopped = true;
export function startTapWatcher() {
  if (!stopped) return;
  stopped = false;
  const run = async () => {
    let wait = 10000;
    try { await pollTaps(); status.error = null; } catch (err) {
      const message = err instanceof Error ? err.message : 'failed';
      if (message !== status.error) console.error('Button tap check failed:', message);
      status.error = message;
      wait = 60000;
    }
    if (!stopped) timer = setTimeout(run, wait);
  };
  timer = setTimeout(run, 5000);
}
export function stopTapWatcher() {
  stopped = true;
  if (timer) clearTimeout(timer);
}

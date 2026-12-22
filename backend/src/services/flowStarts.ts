import { getPrisma } from '../config/db.js';
import { ensureTable } from './buttonReplies.js';
import { resolveSender } from './teleobi.js';
import { rowsOf } from './teleobiCheck.js';

// Teleobi's docs do not say what a template button must carry to start a flow. Its own chat history does: where a tap
// was followed by a flow, the tap holds the payload that started it. This only reads, and keeps no student details.

const API = 'https://api.teleobi.com/api/v1/';
const KEY = 'flow_payloads';
const MAX_CHATS = 120;

export interface TapSeen { payload: string; button: string; template: string; sentVia: string; flowId: string; flowName: string }
export interface Learned { exact: Record<string, string>; pattern: string }

const time = (m: any) => Date.parse(m?.createdAt ?? '') || 0;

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

// Every tap on a template button, with the flow Teleobi ran for it (empty when it ran none).
export function tapsIn(messages: any[]): TapSeen[] {
  return messages.flatMap((m, i) => {
    if (m.direction !== 'inbound' || m.messageType !== 'button') return [];
    const next = messages.findIndex((o, j) => j > i && o.direction === 'inbound');
    const flow = messages.slice(i + 1, next < 0 ? undefined : next)
      .find(o => o.sent_via?.kind === 'bot_flow' && time(o) - time(m) < 120000);
    const sent = messages.find(o => o.direction !== 'inbound' && o.wa_message_id && o.wa_message_id === m.reply_message_id);
    return [{
      payload: String(m.metadata?.button?.payload ?? m.interactiveData?.button_reply?.id ?? '').slice(0, 256),
      button: String(m.metadata?.button?.text ?? m.interactiveData?.button_reply?.title ?? m.content ?? '').slice(0, 100),
      template: String(sent?.template?.template_name ?? ''), sentVia: String(sent?.sent_via?.kind ?? sent?.source ?? ''),
      flowId: String(flow?.sent_via?.ref_id ?? ''), flowName: String(flow?.sent_via?.ref_name ?? ''),
    }];
  });
}

// Which payload starts which flow, using only payloads that point to a single flow. A payload equal to the button's
// text says nothing: WhatsApp fills that in when the sender gave none.
export function learn(taps: TapSeen[]): Learned {
  const started = taps.filter(t => t.flowId && t.payload && t.payload.trim().toLowerCase() !== t.button.trim().toLowerCase());
  const flowsOf = (payload: string) => new Set(started.filter(t => t.payload === payload).map(t => t.flowId)).size;
  const exact: Record<string, string> = {};
  for (const t of started) if (flowsOf(t.payload) === 1) exact[t.flowId] ??= t.payload;
  // The same shape around the flow's own ID in two different flows is a rule that fits every flow.
  const shapes = Object.entries(exact).filter(([id, p]) => p.includes(id)).map(([id, p]) => p.split(id).join('{flow}'));
  return { exact, pattern: shapes.find((s, i) => shapes.indexOf(s) !== i) ?? '' };
}

export async function getLearned(): Promise<Learned> {
  await ensureTable();
  const rows = await getPrisma().$queryRawUnsafe<Array<{ value: any }>>('SELECT value FROM app_kv WHERE key = $1', KEY);
  return { exact: rows[0]?.value?.exact ?? {}, pattern: rows[0]?.value?.pattern ?? '' };
}

export const payloadFor = (learned: Learned, flowId: string): string | undefined =>
  learned.exact[flowId] ?? (learned.pattern ? learned.pattern.split('{flow}').join(flowId) : undefined);

export async function findFlowStarts() {
  const key = process.env.WHATSAPP_API_KEY?.trim();
  if (!key) return { error: 'Teleobi API key missing' };
  const problems: string[] = [];
  const read = async (path: string) => {
    try {
      const response = await fetch(API + path, {
        headers: { 'x-api-key': key, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (response.ok) return await response.json() as any;
      problems.push(path.split('?')[0] + ' HTTP ' + response.status);
    } catch { problems.push(path.split('?')[0] + ' failed'); }
    return null;
  };
  const sender = await resolveSender(key);
  if ('error' in sender) return { error: sender.error };
  const pages = await Promise.all([1, 2, 3].map(page => read('chat?page=' + page + '&limit=50')));
  const ids = [...new Set(pages.flatMap(rowsOf).map(r => r?.contact?.id))]
    .filter((id): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id)).slice(0, MAX_CHATS);
  const taps: TapSeen[] = [];
  const queue = [...ids];
  // Teleobi allows 200 calls a minute, shared with sending; stop early rather than use them all.
  const work = async () => {
    for (let id = queue.shift(); id && problems.length < 5; id = queue.shift()) {
      const body = await read('messages?contact_id=' + id + '&whatsapp_phone_number_id=' + sender.from + '&page=1&limit=50');
      if (body) taps.push(...tapsIn(flatMessages(body.messages ?? body.data)));
    }
  };
  await Promise.all([work(), work(), work(), work()]);

  const found = learn(taps);
  const before = await getLearned();
  const learned: Learned = { exact: { ...before.exact, ...found.exact }, pattern: found.pattern || before.pattern };
  await getPrisma().$executeRawUnsafe(
    'INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()',
    KEY, JSON.stringify(learned));
  const groups = new Map<string, TapSeen & { count: number }>();
  for (const t of taps) {
    const k = JSON.stringify(t);
    groups.set(k, { ...t, count: (groups.get(k)?.count ?? 0) + 1 });
  }
  return { chatsRead: ids.length - queue.length, taps: taps.length, tapsThatStartedAFlow: taps.filter(t => t.flowId).length,
    learned, seen: [...groups.values()].sort((a, b) => Number(!!b.flowId) - Number(!!a.flowId) || b.count - a.count).slice(0, 60),
    problems: [...new Set(problems)] };
}

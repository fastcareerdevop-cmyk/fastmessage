import { createConnection } from 'mariadb';
import { dbConfig, getPrisma } from '../config/db.js';
import { normalizeMobile } from '../utils/validators.js';
import { ensureTable, kvGet, kvSet } from './buttonReplies.js';
import { flatMessages } from './flowStarts.js';
import { refreshCounts, replyText, saveReply, saveStatus, statusOf, text, when, type Status } from './messageReport.js';
import { resolveSender } from './teleobi.js';
import { rowsOf } from './teleobiCheck.js';

// Reads replies and statuses from Teleobi; sends nothing. The run lives on the server, so several open pages share one,
// and Teleobi's limit (200 calls a minute, shared with sending) only makes it wait, never give up half way.
// 1. The chat list, 50 chats a call, tells who wrote back. Only those chats are opened, so replies come first.
// 2. Then everyone whose message is not yet known to be delivered or read, one chat at a time.

const API = 'https://api.teleobi.com/api/v1/';
const STATE = 'teleobi_sync';
const STOP = 'teleobi_sync_stop';
const DAY = 86400000;
const PAGE = 50;
const MAX_PAGES = 400;
export const pace = { gap: 500, whileSending: 3000, limitWait: 20000, limitTries: 8, beat: 2000 };

export interface SyncState {
  running: boolean; phase: 'replies' | 'status' | 'done'; checked: number; total: number; updates: number; replies: number;
  waiting: boolean; problem: string; beatAt: number; finishedAt: number;
}
const IDLE: SyncState = { running: false, phase: 'done', checked: 0, total: 0, updates: 0, replies: 0, waiting: false, problem: '', beatAt: 0, finishedAt: 0 };

// Remembered until the server restarts, so the next run reads only what changed.
const chatSeen = new Map<string, string>();
const contactOf = new Map<string, string>();
const checkedAt = new Map<string, number>();
export function forgetSync() { chatSeen.clear(); contactOf.clear(); checkedAt.clear(); }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const safeId = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v) ? v : '');
const idOf = (x: any) => safeId(text(x?.id, x?._id));
const phoneOf = (x: any) => normalizeMobile(text(x?.phone_number, x?.phoneNumber, x?.phone, x?.mobile, x?.wa_id));

export async function syncState(): Promise<SyncState> {
  await ensureTable();
  const state: SyncState = { ...IDLE, ...(await kvGet(STATE)) };
  // A run cut off by a restart no longer reports itself.
  if (state.running && Date.now() - state.beatAt > pace.limitWait + 40000) return { ...state, running: false, phase: 'done' };
  return state;
}

export async function stopSync() {
  await ensureTable();
  await kvSet(STOP, Date.now());
}

let current: Promise<void> | null = null;
export const syncFinished = () => current ?? Promise.resolve();

// Returns once the run is noted as started. Two pages asking at the same moment get the same run.
let starting: Promise<void> | null = null;
export function startSync(options: { campaignId: string; recent: boolean }): Promise<void> {
  starting ??= begin(options).finally(() => { starting = null; });
  return starting;
}

async function begin(options: { campaignId: string; recent: boolean }) {
  if (current || (await syncState()).running) return;
  await kvSet(STATE, { ...IDLE, running: true, phase: 'replies', beatAt: Date.now() });
  current = run(options).catch(async (err) => {
    console.error('Reading replies from Teleobi stopped', err instanceof Error ? err.message : err);
    await kvSet(STATE, { ...IDLE, problem: 'Reading from Teleobi stopped. Press Get latest again.', finishedAt: Date.now() }).catch(() => {});
  }).finally(() => { current = null; });
}

class Halt extends Error {}

async function run({ campaignId, recent }: { campaignId: string; recent: boolean }) {
  const prisma = getPrisma();
  const startedAt = Date.now();
  const state: SyncState = { ...IDLE, running: true, phase: 'replies', beatAt: startedAt };
  const save = () => { state.beatAt = Date.now(); return kvSet(STATE, state); };
  let changed: string[] = [];
  const flush = async () => { const ids = changed; changed = []; await refreshCounts(ids); };
  const lock = await createConnection(dbConfig());
  try {
    // The database frees the lock by itself when this server dies.
    const [row] = await lock.query("SELECT GET_LOCK(CONCAT('fm_teleobi_', DATABASE()), 0) AS ok");
    if (Number(row.ok) !== 1) return;
    const key = process.env.WHATSAPP_API_KEY?.trim();
    if (!key) throw new Halt('Set WHATSAPP_API_KEY in the Hostinger environment variables first.');

    let sending = false;
    let lastBeat = 0;
    const beat = async (now = false) => {
      if (!now && Date.now() - lastBeat < pace.beat) return;
      lastBeat = Date.now();
      await save();
      await lock.query('SELECT 1');
      if (Number(await kvGet(STOP)) > startedAt) throw new Halt('');
      sending = !!(await prisma.campaign.findFirst({ where: { channel: 'whatsapp', campaignStatus: 'Running' }, select: { id: true } }));
    };
    // One call at a time with a pause between them. When Teleobi says "too many", wait and ask again.
    let next = 0;
    const read = async (path: string): Promise<any> => {
      let errors = 0;
      for (let limited = 0; ;) {
        await beat();
        await sleep(next - Date.now());
        next = Date.now() + (sending ? pace.whileSending : pace.gap);
        let status = 0;
        try {
          const response = await fetch(API + path, {
            headers: { 'x-api-key': key, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(20000) });
          if (response.ok) { state.waiting = false; failures = 0; return await response.json(); }
          status = response.status;
        } catch { /* no answer: tried again below */ }
        if (status === 429) {
          if (++limited > pace.limitTries) throw new Halt('Teleobi is busy with other work. Press Get latest again after some time.');
          state.waiting = true;
          await beat(true);
          next = Date.now() + pace.limitWait;
        } else if (status === 401 || status === 403) throw new Halt('Teleobi refused the API key (HTTP ' + status + ').');
        else if (++errors >= 3) {
          if (++failures >= 5) throw new Halt(status ? 'Teleobi answered HTTP ' + status + '. Try again later.' : 'Teleobi did not answer. Try again later.');
          return null;
        } else next = Date.now() + 2 * pace.gap;
      }
    };
    let failures = 0;

    const sender = await resolveSender(key);
    if ('error' in sender) throw new Halt(sender.error);

    const recipients = await prisma.campaignRecipient.findMany({
      where: { sentAt: { gte: new Date(startedAt - 30 * DAY) }, deliveryStatus: { in: ['sent', 'delivered'] }, campaign: { channel: 'whatsapp' } },
      select: { id: true, campaignId: true, mobile: true, sentAt: true, deliveredAt: true, deliveryStatus: true, providerMessageId: true },
      orderBy: { sentAt: 'desc' } });
    type Mine = (typeof recipients)[number];
    const people = new Map<string, Mine[]>();
    for (const r of recipients) {
      const phone = normalizeMobile(r.mobile);
      if (phone) people.set(phone, [...(people.get(phone) ?? []), r]);
    }
    const sentTimes = (own: Mine[]) => own.map((r) => r.sentAt?.getTime() ?? startedAt);

    // Saves every reply and status in one person's chat.
    const readChat = async (phone: string, contactId: string) => {
      const own = people.get(phone)!;
      const body = await read('messages?contact_id=' + contactId + '&whatsapp_phone_number_id=' + sender.from + '&page=1&limit=50');
      if (!body) return false;
      const first = Math.min(...sentTimes(own));
      for (const m of flatMessages(body.messages ?? body.data)) {
        if (m.direction === 'inbound') {
          const at = when(m.createdAt ?? m.created_at);
          if (at.getTime() < first || /^(reaction|system|unsupported)$/i.test(text(m.messageType))) continue;
          const saved = await saveReply({ from: phone, text: replyText(m).slice(0, 1000), messageId: text(m.wa_message_id, m.id), contextId: text(m.reply_message_id) || undefined, at });
          if (saved) { state.updates++; state.replies++; changed.push(saved); }
          continue;
        }
        const r = own.find((x) => x.providerMessageId && [text(m.wa_message_id), text(m.id)].includes(x.providerMessageId));
        if (!r) continue;
        const keep = async (status: Status, at: unknown) => {
          if (await saveStatus(r, status, when(at), text(m.failure_reason))) { state.updates++; changed.push(r.campaignId); }
        };
        const status = statusOf(m);
        // Teleobi keeps delivery_status at "delivered" and tells separately that the student read it.
        const seen = status === 'read' || text(m.wa_status).toLowerCase() === 'read' || (m.is_seen === true && !!m.seen_at);
        if (seen || status === 'delivered') {
          const at = m.delivered_at ?? m.seen_at ?? m.updatedAt ?? m.createdAt;
          await keep('delivered', at);
          r.deliveredAt ??= when(at);
        }
        if (seen) await keep('read', m.seen_at ?? m.readAt ?? m.read_at ?? m.updatedAt ?? m.createdAt);
        else if (status === 'failed') await keep('failed', m.failed_at ?? m.updatedAt ?? m.createdAt);
      }
      checkedAt.set(phone, Date.now());
      return true;
    };

    // 1. Who wrote back.
    const oldest = recipients.length ? Math.min(...recipients.map((r) => r.sentAt?.getTime() ?? startedAt)) : startedAt;
    const listed = new Set<string>();
    state.total = people.size;
    for (let page = 1, quiet = 0; people.size && page <= MAX_PAGES && quiet < 2; page++) {
      const chats = rowsOf(await read('chat?page=' + page + '&limit=' + PAGE));
      let fresh = 0;
      let news = 0;
      for (const chat of chats) {
        const contactId = idOf(chat?.contact) || safeId(chat?.contact_id);
        if (!contactId || listed.has(contactId)) continue;
        listed.add(contactId);
        fresh++;
        const last = chat.lastMessage ?? {};
        const at = Date.parse(last.createdAt ?? last.created_at ?? '') || 0;
        const mark = text(last.id, last.createdAt) + '|' + text(chat.unread_count);
        const known = chatSeen.get(contactId) === mark;
        // Chats come newest first. Two pages with nothing new, or nothing since the first message sent, end the list.
        if (!known && (!at || at >= oldest)) news++;
        const phone = phoneOf(chat?.contact) || phoneOf(chat);
        const own = people.get(phone);
        if (own) {
          contactOf.set(phone, contactId);
          const times = sentTimes(own);
          const inbound = text(last.direction) ? last.direction === 'inbound' : last.fromMe === false;
          // Something after our message, by the student or an answer to them, means there is a reply to read.
          const wrote = !at || (at >= Math.min(...times) && (inbound || Number(chat.unread_count) > 0 || at > Math.max(...times) + 120000));
          if (!known && wrote && !(await readChat(phone, contactId))) continue;
        }
        chatSeen.set(contactId, mark);
      }
      await flush();
      if (!chats.length || !fresh) break;
      quiet = news ? 0 : quiet + 1;
    }

    // 2. Delivered and seen, for those not known yet. Longest unchecked first.
    state.phase = 'status';
    const read30 = new Set((await prisma.campaignLog.findMany({
      where: { eventType: 'webhook_read', createdAt: { gte: new Date(startedAt - 30 * DAY) } }, select: { recipientId: true } })).map((l) => l.recipientId));
    const since = startedAt - (recent ? 3 : 30) * DAY;
    const pause = recent ? 3600000 : 300000;
    const queue = [...people].filter(([phone, own]) => startedAt - (checkedAt.get(phone) ?? 0) > pause
      && own.some((r) => (!campaignId || r.campaignId === campaignId) && r.sentAt!.getTime() >= since && !read30.has(r.id)))
      .sort((a, b) => (checkedAt.get(a[0]) ?? 0) - (checkedAt.get(b[0]) ?? 0));
    state.total = queue.length;
    state.checked = 0;
    await beat(true);
    for (const [phone] of queue) {
      let contactId = contactOf.get(phone) ?? '';
      if (!contactId) {
        const found = rowsOf(await read('contacts?search=' + phone.slice(-10) + '&page=1&limit=20')).find((c) => phoneOf(c) === phone);
        contactId = idOf(found);
        if (contactId) contactOf.set(phone, contactId); else checkedAt.set(phone, Date.now());
      }
      if (contactId) await readChat(phone, contactId);
      if (++state.checked % 20 === 0) await flush();
    }
    await flush();
  } catch (err) {
    if (!(err instanceof Halt)) throw err;
    state.problem = err.message;
    await flush();
  } finally {
    await lock.end().catch(() => {});
  }
  Object.assign(state, { running: false, phase: 'done', waiting: false, finishedAt: Date.now() });
  await save();
}

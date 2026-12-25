import { createHash } from 'crypto';
import { getPrisma, sqlQuery } from '../config/db.js';
import { normalizeMobile } from '../utils/validators.js';
import { IMPORT_MOBILE } from './audienceService.js';
import { clickFrom, mobileForms } from './buttonClicks.js';
import { flatMessages } from './flowStarts.js';
import { recalculateCampaignStats } from './queueService.js';
import { resolveSender } from './teleobi.js';
import { rowsOf } from './teleobiCheck.js';

// Seen and replied are kept as campaign_logs events: webhook_read, reply and button_click.
type Status = 'sent' | 'delivered' | 'read' | 'failed';
interface Reply { from: string; text: string; messageId?: string; contextId?: string; at: Date }

const text = (...values: unknown[]) => {
  for (const v of values) if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim();
  return '';
};
const when = (value: unknown) => {
  const n = Number(value);
  const d = Number.isFinite(n) && n > 0 ? new Date(n < 1e12 ? n * 1000 : n) : new Date(String(value ?? ''));
  return Number.isNaN(d.getTime()) || d.getTime() > Date.now() ? new Date() : d;
};
const statusOf = (m: any): Status | null => {
  const s = text(m?.delivery_status, m?.deliveryStatus, m?.message_status, m?.messageStatus, m?.status).toLowerCase();
  return s === 'seen' ? 'read' : ['sent', 'delivered', 'read', 'failed'].includes(s) ? (s as Status) : null;
};
const replyText = (m: any) => text(m?.text?.body, m?.text, m?.content?.text, m?.content?.body, m?.content, m?.body, m?.caption,
  m?.button?.text, m?.metadata?.button?.text, m?.interactiveData?.button_reply?.title, m?.interactive?.button_reply?.title) ||
  '[' + (text(m?.type, m?.message_type, m?.messageType) || 'message') + ']';

// Status changes and typed replies in one webhook body, in Meta's shape or a flat one. Taps are handled by buttonClicks.
export function parseMessageEvents(body: any) {
  const statuses: Array<{ ids: string[]; status: Status; at: Date; error: string }> = [];
  const replies: Reply[] = [];
  const inboundEvent = /receiv|incoming|inbound/i.test(text(body?.event, body?.event_type, body?.type));
  const seen = new Set<any>();
  const walk = (node: any, parent: any, key: string, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 12 || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) { node.forEach((item) => walk(item, parent, key, depth + 1)); return; }
    const ids = [node.wa_message_id, node.message_id, node.messageId, node.wamid, node.id, node._id].map((v) => text(v)).filter(Boolean);
    const direction = text(node.direction).toLowerCase();
    const from = normalizeMobile(text(node.from, node.wa_id, node.sender?.phone, node.phone, node.mobile, node.contact?.phone, parent?.contacts?.[0]?.wa_id));
    // An echo of our own message must never count as a student's reply.
    const inbound = direction ? direction === 'inbound' || direction === 'incoming' : key === 'messages' ? !!parent?.contacts : inboundEvent;
    if (inbound && from && text(node.type, node.message_type, node.messageType, node.text?.body, node.text)) {
      if (!clickFrom(node, parent) && !/^(reaction|system|unsupported)$/i.test(text(node.type, node.message_type, node.messageType))) {
        replies.push({ from, text: replyText(node).slice(0, 1000), messageId: ids[0],
          contextId: text(node.context?.id, node.reply_message_id, node.context_message_id) || undefined,
          at: when(node.timestamp ?? node.created_at ?? node.createdAt) });
      }
      return;
    }
    const status = statusOf(node);
    if (status && ids.length) {
      statuses.push({ ids, status, at: when(node.timestamp ?? node.updated_at ?? node.updatedAt),
        error: text(node.errors?.[0]?.title, node.error_message, node.failure_reason, node.error) });
      return;
    }
    for (const [k, value] of Object.entries(node)) walk(value, node, k, depth + 1);
  };
  walk(body, null, '', 0);
  return { statuses, replies };
}

async function saveStatus(recipient: any, status: Status, at: Date, error = '') {
  const prisma = getPrisma();
  const known = await prisma.campaignLog.findFirst({ where: { recipientId: recipient.id, eventType: 'webhook_' + status }, select: { id: true } });
  if (known) return false;
  // Events can arrive late or out of order: a delivered message never goes back to sent or failed.
  if (status === 'read' || status === 'delivered') {
    await prisma.campaignRecipient.update({ where: { id: recipient.id }, data: { deliveryStatus: 'delivered', deliveredAt: recipient.deliveredAt ?? at, errorMessage: null } });
  } else if (status === 'failed') {
    const changed = await prisma.campaignRecipient.updateMany({ where: { id: recipient.id, deliveryStatus: 'sent' },
      data: { deliveryStatus: 'failed', errorMessage: error.slice(0, 500) || 'WhatsApp could not deliver this message' } });
    if (!changed.count) return false;
  } else return false;
  // The fixed id keeps one row when the same event arrives twice at once.
  await prisma.campaignLog.createMany({ skipDuplicates: true, data: [{ id: status + '_' + recipient.id, campaignId: recipient.campaignId, recipientId: recipient.id,
    eventType: 'webhook_' + status, createdAt: at, response: { status, ...(error ? { error } : {}) } }] });
  return true;
}

// A reply belongs to the message it quotes, else to the last campaign message sent to that number in the 14 days before it.
async function saveReply(reply: Reply) {
  const prisma = getPrisma();
  if (reply.messageId && await prisma.campaignLog.findFirst({ where: { eventType: { in: ['reply', 'button_click'] }, response: { path: '$.messageId', equals: reply.messageId } }, select: { id: true } })) return null;
  const quoted = reply.contextId ? await prisma.campaignRecipient.findFirst({ where: { providerMessageId: reply.contextId } }) : null;
  const recipient = quoted ?? await prisma.campaignRecipient.findFirst({
    where: {
      OR: [{ mobile: { in: mobileForms(reply.from) } }, { contactKey: 'mob:' + reply.from }],
      sentAt: { gte: new Date(reply.at.getTime() - 14 * 86400000), lte: reply.at },
      campaign: { channel: 'whatsapp' },
    },
    orderBy: { sentAt: 'desc' },
  });
  if (!recipient) return null;
  const id = 'reply_' + createHash('sha256').update(reply.messageId || JSON.stringify(reply)).digest('hex');
  const saved = await prisma.campaignLog.createMany({ skipDuplicates: true, data: [{ id, campaignId: recipient.campaignId, recipientId: recipient.id, eventType: 'reply',
    createdAt: reply.at, response: { text: reply.text, messageId: reply.messageId ?? null, at: reply.at.toISOString() } }] });
  if (!saved.count) return null;
  // Whoever replies has received the message.
  await prisma.campaignRecipient.updateMany({ where: { id: recipient.id, deliveryStatus: 'sent' }, data: { deliveryStatus: 'delivered', deliveredAt: reply.at } });
  return recipient.campaignId as string;
}

async function refreshCounts(campaignIds: Iterable<string>) {
  for (const id of new Set(campaignIds)) await recalculateCampaignStats(id);
}

export async function recordMessageEvents(body: unknown) {
  const { statuses, replies } = parseMessageEvents(body);
  const changed: string[] = [];
  for (const s of statuses) {
    const recipient = await getPrisma().campaignRecipient.findFirst({ where: { providerMessageId: { in: s.ids } } });
    if (recipient && await saveStatus(recipient, s.status, s.at, s.error)) changed.push(recipient.campaignId);
  }
  for (const r of replies) {
    const campaignId = await saveReply(r);
    if (campaignId) changed.push(campaignId);
  }
  await refreshCounts(changed);
}

const BATCH = 20;
// Reads chats from Teleobi, sends nothing. One call checks a small batch; the page repeats it with the returned cursor.
// Newest messages first. recent limits it to the last 3 days, for the refresh the page does by itself.
export async function checkTeleobi(campaignId: string, after: string, recent = false) {
  const key = process.env.WHATSAPP_API_KEY?.trim();
  if (!key) return { error: 'Set WHATSAPP_API_KEY in the Hostinger environment variables first.' };
  const sender = await resolveSender(key);
  if ('error' in sender) return { error: sender.error };
  const prisma = getPrisma();
  const recipients = await prisma.campaignRecipient.findMany({
    where: { ...(campaignId ? { campaignId } : {}), ...(after ? { id: { lt: after } } : {}), sentAt: { gte: new Date(Date.now() - (recent ? 3 : 30) * 86400000) },
      deliveryStatus: { in: ['sent', 'delivered'] }, campaign: { channel: 'whatsapp' } },
    orderBy: { id: 'desc' }, take: BATCH });
  const problems = new Set<string>();
  const read = async (path: string) => {
    try {
      const response = await fetch('https://api.teleobi.com/api/v1/' + path, {
        headers: { 'x-api-key': key, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (response.ok) return await response.json() as any;
      problems.add('Teleobi answered HTTP ' + response.status);
    } catch { problems.add('Teleobi did not answer'); }
    return null;
  };
  const changed: string[] = [];
  let updates = 0;
  let chatsFound = 0;
  const phoneOf = (x: any) => normalizeMobile(text(x?.phone_number, x?.phoneNumber, x?.phone, x?.mobile, x?.wa_id));
  const idOf = (x: any) => text(x?.id, x?._id);
  // One person can have several messages in a batch; their chat is read once.
  const byPhone = new Map<string, typeof recipients>();
  for (const r of recipients) byPhone.set(normalizeMobile(r.mobile), [...(byPhone.get(normalizeMobile(r.mobile)) ?? []), r]);
  let checked = byPhone.get('')?.length ?? 0;
  byPhone.delete('');
  const queue = [...byPhone];
  const work = async () => {
    for (let next = queue.shift(); next && problems.size < 3; next = queue.shift()) {
      const [phone, own] = next;
      // Teleobi allows 200 calls a minute, shared with sending.
      const pause = new Promise((resolve) => setTimeout(resolve, 1800));
      const chat = rowsOf(await read('chat?search=' + phone.slice(-10) + '&page=1&limit=20')).find((c) => [c, c?.contact].some((x) => phoneOf(x) === phone));
      const contactId = idOf(chat?.contact) || idOf(rowsOf(chat ? null : await read('contacts?search=' + phone.slice(-10) + '&page=1&limit=20')).find((c) => phoneOf(c) === phone));
      if (/^[A-Za-z0-9_-]+$/.test(contactId)) {
        const body = await read('messages?contact_id=' + contactId + '&whatsapp_phone_number_id=' + sender.from + '&page=1&limit=50');
        const messages = flatMessages(body?.messages ?? body?.data);
        if (messages.length) chatsFound++;
        const first = Math.min(...own.map((r) => r.sentAt?.getTime() ?? Infinity));
        for (const m of messages) {
          if (m.direction === 'inbound') {
            const at = when(m.createdAt ?? m.created_at);
            if (at.getTime() < first || /^(reaction|system|unsupported)$/i.test(text(m.messageType))) continue;
            const saved = await saveReply({ from: phone, text: replyText(m).slice(0, 1000), messageId: text(m.wa_message_id, m.id), contextId: text(m.reply_message_id) || undefined, at });
            if (saved) { updates++; changed.push(saved); }
            continue;
          }
          const r = own.find((x) => x.providerMessageId && [text(m.wa_message_id), text(m.id)].includes(x.providerMessageId));
          if (!r) continue;
          const save = async (status: Status, at: unknown) => {
            if (await saveStatus(r, status, when(at), text(m.failure_reason))) { updates++; changed.push(r.campaignId); }
          };
          const status = statusOf(m);
          // Teleobi keeps delivery_status at "delivered" and tells separately that the student read it.
          const seen = status === 'read' || text(m.wa_status).toLowerCase() === 'read' || (m.is_seen === true && !!m.seen_at);
          if (seen || status === 'delivered') {
            const at = m.delivered_at ?? m.seen_at ?? m.updatedAt ?? m.createdAt;
            await save('delivered', at);
            r.deliveredAt ??= when(at);
          }
          if (seen) await save('read', m.seen_at ?? m.readAt ?? m.read_at ?? m.updatedAt ?? m.createdAt);
          else if (status === 'failed') await save('failed', m.failed_at ?? m.updatedAt ?? m.createdAt);
        }
      }
      checked += own.length;
      await pause;
    }
  };
  await Promise.all([work(), work()]);
  await refreshCounts(changed);
  return { checked, updates, chatsFound, problems: [...problems],
    next: recipients.length === BATCH && !problems.size ? recipients[recipients.length - 1].id : null };
}

const SENT = `r."deliveryStatus" IN ('sent', 'delivered')`;
const SEEN = `(e."readAt" IS NOT NULL OR e."repliedAt" IS NOT NULL)`;
const FILTERS: Record<string, string> = {
  sent: SENT,
  delivered: `(r."deliveryStatus" = 'delivered' OR ${SEEN})`,
  seen: SEEN,
  not_seen: `${SENT} AND NOT ${SEEN}`,
  replied: `e."repliedAt" IS NOT NULL`,
  not_replied: `${SENT} AND e."repliedAt" IS NULL`,
  failed: `r."deliveryStatus" = 'failed'`,
  waiting: `r."deliveryStatus" IN ('pending', 'queued', 'sending')`,
  skipped: `r."deliveryStatus" = 'skipped'`,
};

export const REPORT_TABLES = ['order_list', 'ca_data', 'download_data', 'excel_upload'];

// Messages sent to the people of one table. A campaign keeps the tables it was made from; when it had several,
// or a list that takes in Order List, each person is looked up in the table by mobile number.
function inTable(table: string) {
  const uses = (key: string) => `JSON_CONTAINS(c."audienceSource", '"${key}"')`;
  const wide = table === 'order_list' ? ['all_students', 'enrolled_student', 'existing_customers'].map((k) => ` OR ${uses(k)}`).join('') : '';
  return `((${uses(table)} AND JSON_LENGTH(c."audienceSource") = 1)
    OR ((${uses(table)}${wide}) AND r."contactKey" IN (SELECT 'mob:' || ${IMPORT_MOBILE} FROM "${table}" i)))`;
}

// from and to are days in Indian time (YYYY-MM-DD) on which the message was sent.
export async function messageReport(options: { campaignId: string; status: string; search: string; table: string; from: string; to: string; page: number; limit: number }) {
  const params: unknown[] = [];
  const param = (v: unknown) => '$' + params.push(v);
  // A reply also counts as seen: some people switch read receipts off.
  const from = `FROM campaign_recipients r
    JOIN campaigns c ON c.id = r."campaignId" AND c.channel = 'whatsapp' ${options.campaignId ? `AND c.id = ${param(options.campaignId)}` : ''}
    LEFT JOIN (
      SELECT "recipientId", MIN(CASE WHEN "eventType" = 'webhook_read' THEN "createdAt" END) AS "readAt",
        MAX(CASE WHEN "eventType" <> 'webhook_read' THEN "createdAt" END) AS "repliedAt"
      FROM campaign_logs WHERE "eventType" IN ('webhook_read', 'reply', 'button_click') AND "recipientId" IS NOT NULL
        ${options.campaignId ? `AND "campaignId" = ${param(options.campaignId)}` : ''}
      GROUP BY "recipientId"
    ) e ON e."recipientId" = r.id`;
  const count = (condition: string) => `COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END), 0)`;
  // The table and the dates narrow the numbers on top as well; the status and the search only the list.
  const day = `DATE(COALESCE(r."sentAt", r."createdAt") + INTERVAL 330 MINUTE)`;
  const scope = [
    ...(options.table ? [inTable(options.table)] : []),
    ...(options.from ? [`${day} >= ${param(options.from)}`] : []),
    ...(options.to ? [`${day} <= ${param(options.to)}`] : []),
  ];
  const { rows: [summary] } = await sqlQuery(`SELECT COUNT(*) AS total, COUNT(DISTINCT CASE WHEN ${SENT} THEN r."contactKey" END) AS students,
    ${Object.entries(FILTERS).map(([k, v]) => `${count(v)} AS ${k}`).join(', ')} ${from} ${scope.length ? 'WHERE ' + scope.join(' AND ') : ''}`, params);

  const where = [...scope, ...(FILTERS[options.status] ? [FILTERS[options.status]] : [])];
  if (options.search) {
    const p = param('%' + options.search.replace(/[\\%_]/g, '\\$&') + '%');
    where.push(`(r."studentName" LIKE ${p} OR r.mobile LIKE ${p} OR r.course LIKE ${p} OR r.city LIKE ${p})`);
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const { rows: [{ found }] } = await sqlQuery(`SELECT COUNT(*) AS found ${from} ${whereSql}`, params);
  const { rows } = await sqlQuery(`SELECT r.id, r."studentName", r.mobile, r.course, r.city, r."deliveryStatus", r."errorMessage", r."sentAt", r."deliveredAt",
      c.id AS "campaignId", c."campaignName", e."readAt", e."repliedAt"
    ${from} ${whereSql} ORDER BY COALESCE(r."sentAt", r."createdAt") DESC, r.id DESC LIMIT ${options.limit} OFFSET ${(options.page - 1) * options.limit}`, params);

  const prisma = getPrisma();
  const logs = rows.length ? await prisma.campaignLog.findMany({
    where: { recipientId: { in: rows.map((r) => r.id) }, eventType: { in: ['reply', 'button_click'] } }, orderBy: { createdAt: 'asc' } }) : [];
  const campaigns = await prisma.campaign.findMany({ where: { channel: 'whatsapp' }, orderBy: { createdAt: 'desc' }, take: 200,
    select: { id: true, campaignName: true, createdAt: true } });
  return {
    summary: Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, Number(v)])),
    rows: rows.map((r) => ({ ...r, seenAt: r.readAt ?? r.repliedAt, replies: logs.filter((l) => l.recipientId === r.id).map((l) => {
      const x = (l.response || {}) as any;
      return { text: String(x.text ?? x.button ?? ''), button: l.eventType === 'button_click', at: x.at || l.createdAt };
    }) })),
    total: Number(found), page: options.page, totalPages: Math.max(1, Math.ceil(Number(found) / options.limit)), campaigns,
    webhookReady: !!process.env.TELEOBI_WEBHOOK_SECRET?.trim(),
  };
}

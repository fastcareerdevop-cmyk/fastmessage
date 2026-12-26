import { timingSafeEqual } from 'crypto';
import { getPrisma } from '../config/db.js';
import { normalizeMobile } from '../utils/validators.js';

export interface ButtonClick {
  from: string;
  button: string;
  payload?: string;
  contextId?: string;
  messageId?: string;
  at: Date;
}

// Last few webhook bodies, kept in memory only, so an admin can see Teleobi's real format.
const recent: Array<{ receivedAt: string; clicks: number; body: unknown }> = [];
export function recentTeleobiWebhooks() {
  return recent.slice();
}

export function webhookKeyMatches(given: unknown): boolean {
  const expected = process.env.TELEOBI_WEBHOOK_SECRET?.trim();
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const text = (...values: unknown[]) => {
  for (const v of values) if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim();
  return '';
};

function timeOf(value: unknown): Date {
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) return new Date(n < 1e12 ? n * 1000 : n);
  const d = new Date(String(value ?? ''));
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

// One inbound message (Meta shape or a flat BSP shape) → a click, if it is a button reply.
export function clickFrom(msg: any, parent: any): ButtonClick | null {
  if (!msg || typeof msg !== 'object') return null;
  const button = text(
    msg.button?.text, msg.button?.title, msg.interactive?.button_reply?.title, msg.interactive?.list_reply?.title,
    msg.button_reply?.title, msg.buttonReply?.title, msg.quick_reply?.title, msg.reply?.title,
    msg.button_text, msg.buttonText, msg.button_title, msg.buttonTitle,
    typeof msg.button === 'string' ? msg.button : '',
    /^(button|quick_reply|interactive|button_reply)$/i.test(text(msg.type, msg.message_type)) ? text(msg.text?.body, msg.text, msg.body) : '',
  );
  if (!button) return null;
  const from = normalizeMobile(text(
    msg.from, msg.wa_id, msg.waId, msg.sender?.phone, msg.sender, msg.phone, msg.mobile, msg.customer?.phone,
    msg.contact?.phone, msg.contact?.wa_id, parent?.contacts?.[0]?.wa_id, parent?.from, parent?.phone,
    parent?.sender?.phone, parent?.contact?.phone, parent?.customer?.phone,
  ));
  if (!from) return null;
  return {
    from,
    button: button.slice(0, 200),
    payload: text(msg.button?.payload, msg.interactive?.button_reply?.id, msg.button_payload, msg.payload).slice(0, 200) || undefined,
    contextId: text(msg.context?.id, msg.context_message_id, msg.contextMessageId, msg.reply_to, msg.replyTo,
      msg.original_message_id, msg.quoted_message_id, parent?.context?.id) || undefined,
    messageId: text(msg.id, msg.message_id, msg.messageId, msg.wamid) || undefined,
    at: timeOf(msg.timestamp ?? msg.created_at ?? msg.createdAt ?? parent?.timestamp),
  };
}

export function parseButtonClicks(body: any): ButtonClick[] {
  const found: ButtonClick[] = [];
  const seen = new Set<any>();
  const walk = (node: any, parent: any, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 12 || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) { node.forEach(item => walk(item, parent, depth + 1)); return; }
    const click = clickFrom(node, parent);
    if (click) { found.push(click); return; }
    for (const value of Object.values(node)) walk(value, node, depth + 1);
  };
  walk(body, null, 0);
  return found;
}

export function mobileForms(phone: string): string[] {
  const ten = phone.slice(-10);
  return [phone, ten, '+' + phone, '0' + ten, '+91' + ten, '91' + ten, '+91 ' + ten];
}

// Store each click against the campaign message it answers: by WhatsApp message ID (a campaign
// message or an earlier auto-reply), else the most recent WhatsApp campaign message to that
// number in the last 14 days. Returns what to auto-reply to, so the webhook can answer first.
export async function recordButtonClicks(body: unknown) {
  const clicks = parseButtonClicks(body);
  recent.unshift({ receivedAt: new Date().toISOString(), clicks: clicks.length, body });
  recent.length = Math.min(recent.length, 10);
  const prisma = getPrisma();
  const replies: Array<{ recipient: any; click: ButtonClick; templateName: string }> = [];
  const campaignTemplate = async (campaignId: string) => {
    const c = await prisma.campaign.findUnique({ where: { id: campaignId }, include: { template: true } });
    // A flow picked in Create Campaign wins over the template's own rules.
    const chosen = String((c?.filterCriteria as any)?.buttonFlow || '').trim();
    return chosen || c?.template?.whatsappTemplateName || c?.template?.name || '';
  };
  for (const click of clicks) {
    if (click.messageId) {
      const dup = await prisma.campaignLog.findFirst({
        where: { eventType: 'button_click', response: { path: '$.messageId', equals: click.messageId } },
        select: { id: true },
      });
      if (dup) continue;
    }
    let recipient: any = null;
    let templateName = '';
    let matchedBy = 'mobile';
    if (click.contextId) {
      recipient = await prisma.campaignRecipient.findFirst({ where: { providerMessageId: click.contextId } });
      if (recipient) matchedBy = 'message';
      else {
        const reply = await prisma.campaignLog.findFirst({
          where: { eventType: 'auto_reply', response: { path: '$.providerMessageId', equals: click.contextId } },
          include: { recipient: true },
        });
        if (reply?.recipient) {
          recipient = reply.recipient;
          templateName = String((reply.response as any)?.templateName || '');
          matchedBy = 'auto_reply';
        }
      }
    }
    if (!recipient) {
      recipient = await prisma.campaignRecipient.findFirst({
        where: {
          OR: [{ mobile: { in: mobileForms(click.from) } }, { contactKey: 'mob:' + click.from }],
          deliveryStatus: { in: ['sent', 'delivered'] },
          sentAt: { gte: new Date(Date.now() - 14 * 86400000) },
          campaign: { channel: 'whatsapp' },
        },
        orderBy: { sentAt: 'desc' },
      });
      if (recipient) {
        // A newer auto-reply template (a flow step) is what the student most likely tapped.
        const lastReply = await prisma.campaignLog.findFirst({
          where: { recipientId: recipient.id, eventType: 'auto_reply', createdAt: { gt: recipient.sentAt ?? new Date(0) } },
          orderBy: { createdAt: 'desc' },
        });
        templateName = String((lastReply?.response as any)?.templateName || '');
      }
    }
    if (!recipient) continue;
    if (!templateName) templateName = await campaignTemplate(recipient.campaignId);
    await prisma.campaignLog.create({
      data: {
        campaignId: recipient.campaignId,
        recipientId: recipient.id,
        eventType: 'button_click',
        response: {
          button: click.button, payload: click.payload ?? null, messageId: click.messageId ?? null,
          at: click.at.toISOString(), matchedBy, templateName,
        },
      },
    });
    replies.push({ recipient, click, templateName });
  }
  return { clicks: clicks.length, matched: replies.length, replies };
}

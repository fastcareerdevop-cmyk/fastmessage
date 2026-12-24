import { z } from 'zod';
import { getPrisma } from '../config/db.js';
import { doNotSendCheck } from './audienceService.js';
import { getDecryptedSettings } from './settingsService.js';
import { sendWhatsAppMessage } from './messagingService.js';
import { sendTeleobiText } from './teleobi.js';
import { renderTemplateText, normalizeMobile } from '../utils/validators.js';

// Button reply rules: "when someone taps <button> on <template>, send <reply>".
// A reply template that has its own buttons can trigger more rules, which makes a flow.
export const ruleSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
  name: z.string().trim().max(100).default(''),
  enabled: z.boolean().default(true),
  templateName: z.string().trim().max(200).default(''),
  buttonText: z.string().trim().min(1).max(200),
  replyType: z.enum(['text', 'template']),
  text: z.string().max(4096).optional(),
  templateId: z.string().max(60).optional(),
  values: z.record(z.string().regex(/^[1-9]\d?$/), z.string().max(1000)).optional(),
  headerUrl: z.string().trim().max(1000).regex(/^(https:\/\/\S+)?$/, 'Header link must start with https://').optional(),
}).superRefine((r, ctx) => {
  if (r.replyType === 'text' && !r.text?.trim()) ctx.addIssue({ code: 'custom', message: 'Reply text is required', path: ['text'] });
  if (r.replyType === 'template' && !r.templateId) ctx.addIssue({ code: 'custom', message: 'Pick a reply template', path: ['templateId'] });
});
export const rulesSchema = z.array(ruleSchema).max(300);
export type ButtonRule = z.infer<typeof ruleSchema>;

const KEY = 'button_reply_rules';
let tableReady = false;

export async function ensureTable() {
  if (tableReady) return;
  await getPrisma().$executeRawUnsafe(
    'CREATE TABLE IF NOT EXISTS app_kv (`key` VARCHAR(191) PRIMARY KEY, value LONGTEXT NOT NULL, updated_at DATETIME(3) NOT NULL) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
  tableReady = true;
}

// Small settings stored as JSON text by name.
export async function kvGet(key: string): Promise<any> {
  const rows = await getPrisma().$queryRawUnsafe<Array<{ value: unknown }>>('SELECT value FROM app_kv WHERE `key` = ?', key);
  const value = rows[0]?.value;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

export async function kvSet(key: string, value: unknown) {
  await getPrisma().$executeRawUnsafe(
    'INSERT INTO app_kv (`key`, value, updated_at) VALUES (?, ?, UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = VALUES(updated_at)',
    key, JSON.stringify(value));
}

export async function getButtonRules(): Promise<ButtonRule[]> {
  await ensureTable();
  const value = await kvGet(KEY);
  const parsed = rulesSchema.safeParse(value ?? []);
  return parsed.success ? parsed.data : [];
}

export async function saveButtonRules(rules: ButtonRule[]) {
  await ensureTable();
  await kvSet(KEY, rules);
  return rules;
}

// Teleobi flows the admin saved by name and ID, since Teleobi's API does not list flows.
export const savedFlowsSchema = z.array(z.object({
  id: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'Flow ID: only letters, numbers, - and _'),
  name: z.string().trim().min(1, 'Flow name is required').max(100),
})).max(200);
export type SavedFlow = z.infer<typeof savedFlowsSchema>[number];
const FLOWS_KEY = 'teleobi_saved_flows';

export async function getSavedFlows(): Promise<SavedFlow[]> {
  await ensureTable();
  const value = await kvGet(FLOWS_KEY);
  const parsed = savedFlowsSchema.safeParse(value ?? []);
  return parsed.success ? parsed.data : [];
}

export async function saveSavedFlows(flows: SavedFlow[]) {
  const unique = flows.filter((f, i) => flows.findIndex(o => o.id === f.id) === i);
  await ensureTable();
  await kvSet(FLOWS_KEY, unique);
  return unique;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function pickRule(rules: ButtonRule[], button: string, templateName: string): ButtonRule | undefined {
  const live = rules.filter(r => r.enabled && same(r.buttonText, button));
  return live.find(r => r.templateName && same(r.templateName, templateName)) ?? live.find(r => !r.templateName);
}

type Recipient = {
  id: string; campaignId: string; contactKey: string; studentId: string | null; studentName: string; mobile: string | null;
  email: string | null; course: string | null; city: string | null; registrationId: string | null; orderId: string | null;
  enrollmentStatus: string | null;
};

const MAX_REPLIES_PER_DAY = 20;

// Send the reply for one click. Logged as an auto_reply event on the campaign.
export async function runButtonReply(recipient: Recipient, click: { button: string; at: Date }, clickedTemplate: string) {
  const prisma = getPrisma();
  const rule = pickRule(await getButtonRules(), click.button, clickedTemplate);
  if (!rule || !recipient.mobile) return null;
  const log = (response: Record<string, unknown>) => prisma.campaignLog.create({ data: {
    campaignId: recipient.campaignId, recipientId: recipient.id, eventType: 'auto_reply',
    response: { ruleId: rule.id, ruleName: rule.name, button: click.button, replyType: rule.replyType, ...response } as any,
  } });

  if (Date.now() - click.at.getTime() > 24 * 3600 * 1000) return log({ success: false, error: 'Click older than 24 hours' });
  const sentToday = await prisma.campaignLog.count({ where: {
    recipientId: recipient.id, eventType: 'auto_reply', createdAt: { gte: new Date(Date.now() - 86400000) } } });
  if (sentToday >= MAX_REPLIES_PER_DAY) return log({ success: false, error: 'Daily auto-reply limit reached' });
  const prefs = await prisma.recipientPreference.findMany({ where: { OR: [
    { contactKey: recipient.contactKey }, ...(recipient.studentId ? [{ studentId: recipient.studentId }] : []) ] } });
  if (prefs.some(p => p.whatsappOptOut) || (await doNotSendCheck())(recipient)) return log({ success: false, error: 'Student opted out' });

  const data = {
    studentName: recipient.studentName, email: recipient.email, mobile: recipient.mobile, course: recipient.course,
    city: recipient.city, registrationId: recipient.registrationId, orderId: recipient.orderId,
    enrollmentStatus: recipient.enrollmentStatus,
  };
  const cfg = await getDecryptedSettings();
  const sandbox = cfg.whatsappProvider === 'sandbox';

  if (rule.replyType === 'text') {
    const text = renderTemplateText(rule.text || '', data).trim();
    const result = sandbox
      ? { success: true, providerMessageId: 'wamid.sandbox.' + Date.now() }
      : cfg.whatsappProvider === 'webhook'
        ? await sendTeleobiText(normalizeMobile(recipient.mobile), text)
        : { success: false, errorMessage: 'Auto replies need the Teleobi provider' };
    return log({ text, success: result.success, providerMessageId: result.providerMessageId ?? null,
      error: result.success ? null : result.errorMessage });
  }

  const template = await prisma.messageTemplate.findUnique({ where: { id: rule.templateId || '' } });
  if (!template || template.channel !== 'whatsapp' || template.status !== 'Approved') {
    return log({ success: false, error: 'Reply template missing or not approved' });
  }
  const values = Object.fromEntries(Object.entries(rule.values || {}).map(([slot, value]) =>
    [slot, renderTemplateText('{{' + slot + '}}', { ...data, templateValues: { [slot]: value } })]));
  const templateName = template.whatsappTemplateName || template.providerTemplateId || template.name;
  const result = await sendWhatsAppMessage({
    notification: {
      eventId: 'auto-' + recipient.id + '-' + Date.now(), approved: true, consent: true, templateBody: template.messageBody,
      fields: {
        student_name: recipient.studentName, course: recipient.course, city: recipient.city,
        registration_id: recipient.registrationId, order_id: recipient.orderId, email: recipient.email,
        enrollment_status: recipient.enrollmentStatus, header_url: rule.headerUrl || undefined, ...values,
      },
    },
    toMobile: recipient.mobile,
    textBody: renderTemplateText(template.messageBody, { ...data, templateValues: rule.values }),
    templateName,
    languageCode: template.whatsappLanguage || 'en',
  });
  return log({ templateName, success: result.success, providerMessageId: result.providerMessageId ?? null,
    error: result.success ? null : result.errorMessage });
}

import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import { z } from 'zod';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import {
  AudienceFilterCriteria,
  AudienceSourceKey,
  exportAudienceExcel,
  getAudienceFilterMetadata,
  queryFilteredAudience,
  updateRecipientPreference,
} from '../services/audienceService.js';
import {
  createTemplate,
  deleteTemplate,
  listTemplates,
  updateTemplate,
} from '../services/templateService.js';
import {
  createCampaign,
  getCampaignReport,
  getDashboardStats,
  listCampaigns,
  pauseCampaign,
  previewCampaignById,
  previewCampaignDraft,
  processWhatsappWebhookEvent,
  resumeCampaign,
  retryCampaignFailed,
  sendCampaign,
} from '../services/campaignService.js';
import {
  getDecryptedSettings,
  getPublicSettings,
  updateSettings,
  verifySmtpConnection,
  verifyWhatsappConnection,
} from '../services/settingsService.js';

const router = Router();

const uploadsDir = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safeName}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

// --- Webhooks (unauthenticated, verified by Meta token) ---
router.get('/webhooks/whatsapp', async (req, res, next) => {
  try {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const cfg = await getDecryptedSettings();
    if (mode === 'subscribe' && token && token === cfg.whatsappWebhookVerifyToken) {
      res.status(200).send(challenge);
      return;
    }
    res.status(403).json({ success: false, message: 'Webhook verification failed' });
  } catch (err) {
    next(err);
  }
});

router.post('/webhooks/whatsapp', async (req, res, next) => {
  try {
    const result = await processWhatsappWebhookEvent(req.body);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

// Protect all Admin Campaign endpoints
router.use(authenticate, requireAdmin);

// --- Dashboard ---
router.get('/dashboard', async (_req, res, next) => {
  try {
    const stats = await getDashboardStats();
    res.json({ success: true, ...stats });
  } catch (err) {
    next(err);
  }
});

// --- Audience ---
const filterSchema = z.object({
  lastInboundAt: z.string().datetime().optional(),
  date: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/).optional(),
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  customMessage: z.string().trim().max(500).optional(),
  audienceSources: z
    .array(
      z.enum([
        'all_students',
        'registered_student',
        'enrolled_student',
        'job_candidates',
        'new_inquiries',
        'existing_customers',
        'custom_audience',
      ])
    )
    .optional(),
  course: z.string().optional(),
  enrollment: z.string().optional(),
  orderDate: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  lectureBooking: z.string().optional(),
  studentName: z.string().optional(),
  mobile: z.string().optional(),
  city: z.string().optional(),
  cities: z.array(z.string()).optional(),
  attempt: z.string().optional(),
  search: z.string().optional(),
  sortBy: z.string().optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

router.get('/audience/meta', async (_req, res, next) => {
  try {
    const meta = await getAudienceFilterMetadata();
    res.json({ success: true, meta });
  } catch (err) {
    next(err);
  }
});

router.get('/audience', async (req, res, next) => {
  try {
    const rawSources = req.query.audienceSources
      ? String(req.query.audienceSources)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const criteria: AudienceFilterCriteria = {
      audienceSources: rawSources as AudienceSourceKey[] | undefined,
      course: req.query.course ? String(req.query.course) : undefined,
      enrollment: req.query.enrollment ? String(req.query.enrollment) : undefined,
      orderDate: req.query.orderDate ? String(req.query.orderDate) : undefined,
      startDate: req.query.startDate ? String(req.query.startDate) : undefined,
      endDate: req.query.endDate ? String(req.query.endDate) : undefined,
      lectureBooking: req.query.lectureBooking ? String(req.query.lectureBooking) : undefined,
      studentName: req.query.studentName ? String(req.query.studentName) : undefined,
      mobile: req.query.mobile ? String(req.query.mobile) : undefined,
      city: req.query.city ? String(req.query.city) : undefined,
      attempt: req.query.attempt ? String(req.query.attempt) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      sortBy: req.query.sortBy ? String(req.query.sortBy) : undefined,
      sortOrder: req.query.sortOrder === 'asc' ? 'asc' : 'desc',
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 50,
    };

    const [result, meta] = await Promise.all([
      queryFilteredAudience(criteria),
      getAudienceFilterMetadata(),
    ]);

    res.json({ success: true, ...result, meta });
  } catch (err) {
    next(err);
  }
});

router.post('/audience/filter', async (req, res, next) => {
  try {
    const parsed = filterSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid filter criteria',
        errors: parsed.error.flatten(),
      });
      return;
    }

    const result = await queryFilteredAudience(parsed.data);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/audience/export', async (req, res, next) => {
  try {
    const body = req.body || {};
    const parsed = filterSchema.safeParse(body.filterCriteria || body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: 'Invalid export filter criteria' });
      return;
    }

    const buffer = await exportAudienceExcel(
      parsed.data,
      body.selectionMode || 'all_filtered',
      body.selectedContactKeys,
      body.excludedContactKeys
    );

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="filtered-audience.xlsx"');
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

router.put('/audience/preferences', async (req, res, next) => {
  try {
    const schema = z.object({
      contactKey: z.string().min(1),
      studentId: z.string().nullable().optional(),
      whatsappConsent: z.boolean().optional(),
      emailConsent: z.boolean().optional(),
      whatsappOptOut: z.boolean().optional(),
      emailOptOut: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: 'Invalid preference payload' });
      return;
    }

    const updated = await updateRecipientPreference(
      parsed.data.contactKey,
      parsed.data.studentId || null,
      parsed.data
    );
    res.json({ success: true, preference: updated });
  } catch (err) {
    next(err);
  }
});

// --- Templates ---
const templateSchema = z.object({
  name: z.string().min(1).max(150),
  channel: z.enum(['whatsapp', 'email']),
  category: z.string().optional(),
  subject: z.string().optional(),
  messageBody: z.string().min(1),
  htmlBody: z.string().optional(),
  attachments: z
    .array(z.object({ filename: z.string(), url: z.string(), mimeType: z.string().optional() }))
    .optional(),
  providerTemplateId: z.string().optional(),
  whatsappTemplateName: z.string().optional(),
  whatsappLanguage: z.string().optional(),
  status: z.string().optional(),
});

// Read-only provider catalog. A template name alone is not a send mapping.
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
    row.content?.body, row.template_text, row.templateText, row.message_body);
}

function catalogId(row: TeleobiRecord): string {
  const id = row._id ?? row.id ?? row.template_id ?? row.templateId;
  if (typeof id !== 'string' && !Number.isSafeInteger(id)) return '';
  return /^[A-Za-z0-9_-]{1,128}$/.test(String(id)) ? String(id) : '';
}

function parseTeleobiPage(body: TeleobiRecord, waba: string, page: number) {
  const rows = catalogRows(body);
  if (!rows) return { error: 'List Templates returned no recognizable list. Check the Teleobi response example.' };
  const templates: Array<{ id: string; name: string; language: string; category: string; text: string }> = [];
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
    templates.push({
      id: catalogId(outer) || catalogId(row), name,
      language: fieldText(row.language?.code, row.language, row.language_code, row.languageCode,
        row.template_language, row.templateLanguage, row.lang),
      category: fieldText(row.category, row.template_category, row.templateCategory),
      text: previewBody(row),
    });
  }
  const meta = body.data?.pagination ?? body.pagination ?? body.data?.meta ?? body.meta ?? body.data ?? body;
  const pages = Number(meta.total_pages ?? meta.totalPages ?? meta.last_page ?? meta.lastPage);
  const next = meta.has_next_page ?? meta.hasNextPage ?? meta.has_more ?? meta.hasMore;
  const hasNext = typeof next === 'boolean' ? next : pages > 0 ? page < pages : rows.length >= 20;
  const warnings: string[] = [];
  if (skipped.status) warnings.push(skipped.status + ' missing a readable approval status');
  if (skipped.name) warnings.push(skipped.name + ' missing a template name');
  if (skipped.account) warnings.push(skipped.account + ' outside this account or missing a matching ID');
  if (skipped.unapproved) warnings.push(skipped.unapproved + ' without confirmed approval');
  return { templates, page, hasNext, received: rows.length, warnings };
}

async function teleobiCatalog(page: number, selected?: string, previewId?: string) {
  const apiKey = process.env.WHATSAPP_API_KEY?.trim();
  if (!apiKey) return { error: 'Set WHATSAPP_API_KEY on the FastMessage backend.' };
  let waba = process.env.WHATSAPP_WABA_ID?.trim();
  const accounts: string[] = [];
  if (!waba) {
    const numbers = await fetch('https://api.teleobi.com/api/v1/phone-numbers', {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'x-api-key': apiKey, Accept: 'application/json' },
    });
    if (!numbers.ok) return { error: 'Teleobi phone numbers HTTP ' + numbers.status + '. Check workspace access.' };
    const listing = await numbers.json();
    const payload = listing?.data ?? listing;
    const phones = Array.isArray(payload) ? payload : payload?.phone_numbers ?? payload?.numbers ?? payload?.items;
    if (listing?.success === false || !Array.isArray(phones)) {
      return { error: 'Cannot read Teleobi phone numbers. Set WHATSAPP_WABA_ID on Render.' };
    }
    if (!phones.length) return { error: 'No WhatsApp numbers in this Teleobi workspace.' };
    for (const phone of phones) {
      const value = phone?.waba_id;
      if ((typeof value !== 'string' && !Number.isSafeInteger(value)) || !String(value).trim()) {
        return { error: 'Missing or ambiguous account ID. Set WHATSAPP_WABA_ID on Render.' };
      }
      const id = String(value).trim();
      if (!accounts.includes(id)) accounts.push(id);
    }
    if (!selected && accounts.length > 1) {
      return { accounts, templates: [], page: 1, hasNext: false };
    }
    waba = selected || accounts[0];
    if (!accounts.includes(waba)) return { error: 'Select an account in this Teleobi workspace.' };
  } else {
    accounts.push(waba);
    if (selected && selected !== waba) return { error: 'The configured WhatsApp account changed. Reload templates.' };
  }
  const url = new URL('https://api.teleobi.com/api/v1/templates');
  url.search = new URLSearchParams({ waba_id: waba, page: String(page), limit: '20' }).toString();
  const response = await fetch(url, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'x-api-key': apiKey, Accept: 'application/json' },
  });
  if (!response.ok) return { error: 'Teleobi HTTP ' + response.status + '. Check API key and WhatsApp account access.' };
  const body = await response.json();
  if (body?.success === false) return { error: 'Teleobi declined the template list request.' };
  const parsed = parseTeleobiPage(body, waba, page);
  if (previewId && parsed.templates) {
    // Only fetch a provider ID returned on this approved page for this account.
    const item = parsed.templates.find(t => t.id === previewId);
    if (!item) return { error: 'Template no longer on this page. Reload the catalog.' };
    if (!item.text) {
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
      item.text = entry.text;
    }
  }
  return { ...parsed, accounts, waba };
}

const serveTeleobiCatalog: import('express').RequestHandler = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
    res.status(400).json({ message: 'Invalid page' });
    return;
  }
  try {
    const result = await teleobiCatalog(page,
      typeof req.query.waba === 'string' ? req.query.waba : undefined,
      typeof req.query.previewId === 'string' ? req.query.previewId : undefined);
    if ('error' in result) res.status(502).json({ message: result.error });
    else res.json({ ...result, source: 'teleobi' });
  } catch {
    res.status(502).json({ message: 'Unable to read templates from Teleobi. Retry later.' });
  }
};

router.get('/teleobi/templates', serveTeleobiCatalog);

router.get('/templates', async (req, res, next) => {
  try {
    if (req.query.source === 'teleobi') {
      await serveTeleobiCatalog(req, res, next);
      return;
    }
    const channel = req.query.channel ? String(req.query.channel) : undefined;
    const templates = await listTemplates(channel);
    res.json({ success: true, templates });
  } catch (err) {
    next(err);
  }
});

router.post('/templates', async (req, res, next) => {
  try {
    const parsed = templateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid template data',
        errors: parsed.error.flatten(),
      });
      return;
    }
    const template = await createTemplate(parsed.data);
    res.status(201).json({ success: true, template });
  } catch (err) {
    next(err);
  }
});

router.put('/templates/:id', async (req, res, next) => {
  try {
    const parsed = templateSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid template update data',
        errors: parsed.error.flatten(),
      });
      return;
    }
    const template = await updateTemplate(String(req.params.id), parsed.data);
    if (!template) {
      res.status(404).json({ success: false, message: 'Template not found' });
      return;
    }
    res.json({ success: true, template });
  } catch (err) {
    next(err);
  }
});

router.delete('/templates/:id', async (req, res, next) => {
  try {
    await deleteTemplate(String(req.params.id));
    res.json({ success: true, message: 'Template deleted' });
  } catch (err) {
    next(err);
  }
});

router.post('/templates/upload-attachment', upload.single('file'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ success: false, message: 'No file uploaded' });
    return;
  }
  res.json({
    success: true,
    attachment: {
      filename: req.file.originalname,
      url: path.resolve(uploadsDir, req.file.filename),
      mimeType: req.file.mimetype,
    },
  });
});

// --- Communication Settings ---
router.get('/settings', async (_req, res, next) => {
  try {
    const settings = await getPublicSettings();
    res.json({ success: true, settings });
  } catch (err) {
    next(err);
  }
});

router.put('/settings', async (req, res, next) => {
  try {
    const settings = await updateSettings(req.body || {});
    res.json({ success: true, settings });
  } catch (err) {
    next(err);
  }
});

router.post('/settings/test-email', async (_req, res, next) => {
  try {
    const result = await verifySmtpConnection();
    res.json({ success: result.ok, ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/settings/test-whatsapp', async (_req, res, next) => {
  try {
    const result = await verifyWhatsappConnection();
    res.json({ success: result.ok, ...result });
  } catch (err) {
    next(err);
  }
});

// --- Campaigns ---
const campaignCreateSchema = z.object({
  campaignName: z.string().min(1).max(200),
  channel: z.enum(['whatsapp', 'email']),
  templateId: z.string().min(1),
  audienceSources: z
    .array(
      z.enum([
        'all_students',
        'registered_student',
        'enrolled_student',
        'job_candidates',
        'new_inquiries',
        'existing_customers',
        'custom_audience',
      ])
    )
    .optional(),
  filterCriteria: filterSchema.default({}),
  selectionMode: z.enum(['all_filtered', 'manual']).default('all_filtered'),
  selectedContactKeys: z.array(z.string()).optional(),
  excludedContactKeys: z.array(z.string()).optional(),
});

router.get('/', async (req, res, next) => {
  try {
    const result = await listCampaigns({
      channel: req.query.channel ? String(req.query.channel) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/preview', async (req, res, next) => {
  try {
    const schema = campaignCreateSchema.omit({ campaignName: true });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid preview parameters',
        errors: parsed.error.flatten(),
      });
      return;
    }

    const preview = await previewCampaignDraft(parsed.data);
    res.json({ success: true, preview });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const parsed = campaignCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid campaign data',
        errors: parsed.error.flatten(),
      });
      return;
    }

    const campaign = await createCampaign({
      ...parsed.data,
      createdById: req.user?.id,
    });
    res.status(201).json({ success: true, campaign });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/preview', async (req, res, next) => {
  try {
    const preview = await previewCampaignById(String(req.params.id));
    if (!preview) {
      res.status(404).json({ success: false, message: 'Campaign not found' });
      return;
    }
    res.json({ success: true, preview });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/send', async (req, res, next) => {
  try {
    const scheduledAt = req.body?.scheduledAt ? String(req.body.scheduledAt) : undefined;
    const campaign = await sendCampaign(String(req.params.id), scheduledAt);
    if (!campaign) {
      res.status(404).json({ success: false, message: 'Campaign not found' });
      return;
    }
    res.json({ success: true, campaign });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/pause', async (req, res, next) => {
  try {
    const campaign = await pauseCampaign(String(req.params.id));
    if (!campaign) {
      res.status(404).json({ success: false, message: 'Campaign not found' });
      return;
    }
    res.json({ success: true, campaign });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/resume', async (req, res, next) => {
  try {
    const campaign = await resumeCampaign(String(req.params.id));
    if (!campaign) {
      res.status(404).json({ success: false, message: 'Campaign not found' });
      return;
    }
    res.json({ success: true, campaign });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/report', async (req, res, next) => {
  try {
    const report = await getCampaignReport(String(req.params.id), {
      status: req.query.status ? String(req.query.status) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 50,
    });
    if (!report) {
      res.status(404).json({ success: false, message: 'Campaign not found' });
      return;
    }
    res.json({ success: true, ...report });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/retry', async (req, res, next) => {
  try {
    const result = await retryCampaignFailed(String(req.params.id));
    if (!result) {
      res.status(404).json({ success: false, message: 'Campaign not found' });
      return;
    }
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

export default router;

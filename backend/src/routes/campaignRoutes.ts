import { getPrisma } from '../config/db.js';
import { recordMessageEvents } from '../services/messageReport.js';
import { teleobiFlows } from '../services/teleobi.js';
import { checkTeleobiButtons } from '../services/teleobiCheck.js';
import { findFlowStarts, getLearned } from '../services/flowStarts.js';
import { recordButtonClicks, recentTeleobiWebhooks, webhookKeyMatches } from '../services/buttonClicks.js';
import { getButtonRules, saveButtonRules, rulesSchema, getSavedFlows, saveSavedFlows, savedFlowsSchema } from '../services/buttonReplies.js';
import { runButtonReply } from '../services/buttonReplies.js';
import { teleobiCatalog, teleobiApprovedTemplates, teleobiTemplateSamples } from '../services/teleobi.js';
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import { z } from 'zod';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { IMPORT_TABLES, tableFilterFields, tableFiltersSchema, uploadIdSchema } from '../services/importService.js';
import {
  AUDIENCE_SOURCE_KEYS,
  AudienceFilterCriteria,
  AudienceSourceKey,
  exportAudienceExcel,
  getAudienceFilterMetadata,
  queryFilteredAudience,
  deleteAudience, editPerson, recordWhatsappConsent,
  updateRecipientPreference,
} from '../services/audienceService.js';
import { useExportOtp } from '../services/exportOtp.js';
import {
  createTemplate,
  deleteTemplate,
  getTemplateById,
  listTemplates,
  syncTeleobiTemplates,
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

// Teleobi inbound webhook: button clicks on campaign messages. Secured by ?key=TELEOBI_WEBHOOK_SECRET.
router.post('/webhooks/teleobi', async (req, res) => {
  const key = req.query.key ?? req.get('x-webhook-key');
  if (!process.env.TELEOBI_WEBHOOK_SECRET?.trim()) {
    res.status(503).json({ success: false, message: 'Set TELEOBI_WEBHOOK_SECRET on the backend first.' });
    return;
  }
  if (!webhookKeyMatches(key)) {
    res.status(403).json({ success: false, message: 'Invalid webhook key' });
    return;
  }
  try {
    const { replies, ...result } = await recordButtonClicks(req.body);
    res.status(200).json({ success: true, ...result });
    await recordMessageEvents(req.body).catch(err =>
      console.error('Message status or reply not saved', err instanceof Error ? err.message : err));
    // Answer Teleobi first, then send any auto-replies.
    for (const r of replies) {
      await runButtonReply(r.recipient, r.click, r.templateName).catch(err =>
        console.error('Button auto-reply failed', err instanceof Error ? err.message : err));
    }
    return;
  } catch {
    // Always acknowledge so Teleobi does not retry forever; the event is kept in the recent list.
    res.status(200).json({ success: false });
  }
});

// Protect all Admin Campaign endpoints
router.use(authenticate, requireAdmin);

// Button reply rules (auto-replies and flows).
router.get('/button-rules', async (_req, res, next) => {
  try {
    res.json({ success: true, rules: await getButtonRules(), webhookReady: !!process.env.TELEOBI_WEBHOOK_SECRET?.trim() });
  } catch (err) { next(err); }
});

router.put('/button-rules', async (req, res, next) => {
  try {
    const parsed = rulesSchema.safeParse(req.body?.rules);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid rules' });
      return;
    }
    res.json({ success: true, rules: await saveButtonRules(parsed.data) });
  } catch (err) { next(err); }
});

// Read-only: how Teleobi stores button links, and what it received from one test number.
router.post('/teleobi/button-check', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const result = await checkTeleobiButtons(String(req.body?.mobile || ''));
    if ('error' in result) { res.status(400).json({ success: false, message: result.error }); return; }
    res.json({ success: true, ...result });
  } catch (err) { next(err); }
});

// Learn from past chats what Teleobi puts behind a button to start each flow. Reads only; sends nothing.
router.post('/teleobi/flow-starts', async (_req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const result = await findFlowStarts();
    if ('error' in result) { res.status(400).json({ success: false, message: result.error }); return; }
    res.json({ success: true, ...result });
  } catch (err) { next(err); }
});

// Teleobi automation flows, for the Create Campaign "Button flow" dropdown.
router.get('/teleobi/flows', async (_req, res, next) => {
  try {
    // Flows the admin saved come first; any the Teleobi API lists are added after them.
    // Flows seen starting from a button tap are offered too, so they need no typing.
    const [saved, api, learned] = await Promise.all([getSavedFlows(), teleobiFlows(), getLearned()]);
    const listed = 'flows' in api ? api.flows.filter(f => !saved.some(s => s.id === f.id)) : [];
    const seen = Object.entries(learned.exact).filter(([id]) => ![...saved, ...listed].some(f => f.id === id))
      .map(([id, payload]) => ({ id, name: learned.names?.[id] || payload, status: '' }));
    res.json({ success: true, flows: [...saved.map(f => ({ ...f, status: '', saved: true })), ...listed, ...seen],
      ...('error' in api ? { apiError: api.error } : {}) });
  } catch (err) { next(err); }
});

router.put('/teleobi/saved-flows', async (req, res, next) => {
  try {
    const parsed = savedFlowsSchema.safeParse(req.body?.flows);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid flows' });
      return;
    }
    res.json({ success: true, flows: await saveSavedFlows(parsed.data) });
  } catch (err) { next(err); }
});

// Recent auto-replies across campaigns, newest first.
router.get('/button-rules/activity', async (_req, res, next) => {
  try {
    const logs = await getPrisma().campaignLog.findMany({
      where: { eventType: { in: ['button_click', 'auto_reply'] } },
      orderBy: { createdAt: 'desc' }, take: 50,
      include: { recipient: { select: { studentName: true, mobile: true } }, campaign: { select: { campaignName: true } } },
    });
    res.json({ success: true, logs });
  } catch (err) { next(err); }
});

// Last webhook bodies Teleobi sent (memory only), to check its format.
router.get('/webhooks/teleobi/recent', (_req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, events: recentTeleobiWebhooks() });
});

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
  templateValues: z.record(z.string().regex(/^([1-9]\d?|header|header_format)$/), z.string().trim().max(1000)).optional(),
  // After a button tap: one of our Button Replies flows (by its start template) or a Teleobi flow ID.
  buttonFlow: z.string().trim().max(200).optional(),
  teleobiFlowId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).optional(),
  templateValuesByMobile: z
    .record(z.string().regex(/^\d{10,15}$/), z.record(z.string().regex(/^([1-9]\d?|header|header_format)$/), z.string().trim().max(1000)))
    .refine((rows) => Object.keys(rows).length <= 20000, 'At most 20,000 rows')
    .optional(),
  audienceSources: z
    .array(z.enum(AUDIENCE_SOURCE_KEYS))
    .optional(),
  excelUploadId: uploadIdSchema.optional(),
  tableFilters: tableFiltersSchema.optional(),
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

// The columns of the chosen imported tables, with the values to pick from.
router.get('/audience/table-fields', async (req, res, next) => {
  try {
    const wanted = String(req.query.tables || '').split(',');
    const tables = [];
    for (const table of Object.keys(IMPORT_TABLES)) if (wanted.includes(table)) tables.push(await tableFilterFields(table, String(req.query.uploadId || '')));
    res.json({ success: true, tables });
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
    await useExportOtp(req.user!.id, body.otp);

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

router.post('/audience/consent', async (req, res, next) => {
  try {
    const parsed = z.object({
      confirmed: z.literal(true),
      filterCriteria: filterSchema,
      selectionMode: z.enum(['all_filtered', 'manual']),
      selectedContactKeys: z.array(z.string()).optional(),
      excludedContactKeys: z.array(z.string()).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: 'Invalid consent request' });
      return;
    }
    const d = parsed.data;
    res.json({ success: true, ...(await recordWhatsappConsent(d.filterCriteria, d.selectionMode, d.selectedContactKeys, d.excludedContactKeys)) });
  } catch (err) {
    next(err);
  }
});

router.post('/audience/delete', async (req, res, next) => {
  try {
    const parsed = z.object({
      // The number of people the admin saw and confirmed.
      expected: z.number().int().min(1),
      filterCriteria: filterSchema,
      selectionMode: z.enum(['all_filtered', 'manual']),
      selectedContactKeys: z.array(z.string()).optional(),
      excludedContactKeys: z.array(z.string()).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: 'Invalid delete request' });
      return;
    }
    const d = parsed.data;
    const result = await deleteAudience(d.expected, d.filterCriteria, d.selectionMode, d.selectedContactKeys, d.excludedContactKeys);
    if ('changed' in result) {
      res.status(409).json({ success: false, message: 'The list has changed, so nothing was deleted. Check the selection and try again.' });
      return;
    }
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.put('/audience/person', async (req, res, next) => {
  try {
    const parsed = z.object({
      contactKey: z.string().min(1),
      audienceSources: z.array(z.enum(AUDIENCE_SOURCE_KEYS)).min(1),
      changes: z.object({
        name: z.string().trim().min(1).max(190),
        mobile: z.string().trim().max(30),
        email: z.string().trim().max(190),
        course: z.string().trim().max(190),
        city: z.string().trim().max(190),
        doNotSend: z.boolean(),
        whatsappConsent: z.literal(true),
      }).partial().strict(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: 'Check the details and try again' });
      return;
    }
    const problem = await editPerson(parsed.data.contactKey, parsed.data.audienceSources, parsed.data.changes);
    if (problem) res.status(400).json({ success: false, message: problem });
    else res.json({ success: true });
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

// Last campaign's {{n}} values for this template (database only, fast).
router.get('/templates/:id/last-values', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const recent = await getPrisma().campaign.findMany({
      where: { templateId: String(req.params.id) },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { filterCriteria: true, createdAt: true },
    });
    const last = recent.find(c => {
      const values = (c.filterCriteria as any)?.templateValues;
      return values && typeof values === 'object' && Object.keys(values).length > 0;
    });
    const lastValues: Record<string, string> = {};
    for (const [k, v] of Object.entries((last?.filterCriteria as any)?.templateValues || {})) {
      if (/^(\d+|header|header_format)$/.test(k) && typeof v === 'string' && v.trim()) lastValues[k] = v;
    }
    res.json({ success: true, lastValues, lastUsedAt: last?.createdAt });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load saved values.' });
  }
});

// Teleobi "Variable Samples" for this template (live, may be slow).
router.get('/templates/:id/samples', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const template = await getTemplateById(String(req.params.id));
    if (!template || template.channel !== 'whatsapp' || !template.whatsappTemplateName) {
      res.json({ success: true, samples: {} });
      return;
    }
    const result = await teleobiTemplateSamples(template.whatsappTemplateName, template.whatsappLanguage || 'en')
      .catch(() => ({ error: 'Unable to read samples from Teleobi.' }));
    // Teleobi does not always say that a template has a header image, but WhatsApp's own refusal does.
    const refused = await getPrisma().campaignRecipient.findFirst({
      where: { campaign: { templateId: template.id }, errorMessage: { contains: 'Format mismatch, expected ' } },
      select: { errorMessage: true } });
    const needs = /expected (IMAGE|VIDEO|DOCUMENT), received/i.exec(refused?.errorMessage || '')?.[1].toUpperCase();
    res.json({ success: true, samples: { ...(needs ? { header_format: needs } : {}), ...('error' in result ? {} : result.samples) },
      ...('error' in result ? { sampleError: result.error } : {}) });
  } catch {
    res.json({ success: true, samples: {}, sampleError: 'Unable to read samples from Teleobi.' });
  }
});

router.post('/templates/sync-teleobi', async (_req, res, next) => {
  try {
    const result = await teleobiApprovedTemplates();
    if ('error' in result) {
      res.status(502).json({ success: false, message: result.error });
      return;
    }
    const counts = await syncTeleobiTemplates(result.templates);
    res.json({ success: true, ...counts, found: result.templates.length, warnings: result.warnings });
  } catch (err) {
    next(err);
  }
});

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
    .array(z.enum(AUDIENCE_SOURCE_KEYS))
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

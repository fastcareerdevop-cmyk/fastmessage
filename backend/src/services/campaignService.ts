import { getPrisma } from '../config/db.js';
import {
  AudienceFilterCriteria,
  AudienceRecord,
  queryFilteredAudience,
  resolveSelectedRecipients,
} from './audienceService.js';
import { enqueueCampaignJob, recalculateCampaignStats, UNCERTAIN } from './queueService.js';
import { isValidEmail, isValidMobile, normalizeMobile, recipientTemplateValues, renderTemplateText } from '../utils/validators.js';

export interface CreateCampaignInput {
  campaignName: string;
  channel: 'whatsapp' | 'email';
  templateId: string;
  audienceSources?: AudienceFilterCriteria['audienceSources'];
  filterCriteria: AudienceFilterCriteria;
  selectionMode?: 'all_filtered' | 'manual';
  selectedContactKeys?: string[];
  excludedContactKeys?: string[];
  createdById?: string;
}

interface EvaluatedRecipient {
  record: AudienceRecord;
  eligible: boolean;
  reason?: string;
  renderedSubject: string | null;
  renderedBody: string;
}

function evaluateRecipientForChannel(
  record: AudienceRecord,
  channel: 'whatsapp' | 'email',
  template: { subject?: string | null; messageBody: string },
  criteria: AudienceFilterCriteria,
  seen: Set<string>
): EvaluatedRecipient {
  const vars = {
    date: criteria.date, amount: criteria.amount, customMessage: criteria.customMessage,
    templateValues: recipientTemplateValues(criteria, record.mobile),
    studentName: record.studentName,
    email: record.email,
    mobile: record.mobile,
    course: record.course,
    city: record.city,
    registrationId: record.registrationId,
    orderId: record.orderId,
    enrollmentStatus: record.enrollmentStatus,
  };

  const renderedBody = renderTemplateText(template.messageBody, vars);
  const renderedSubject =
    channel === 'email' ? renderTemplateText(template.subject || 'Update from FAST India', vars) : null;

  if (record.doNotSend) return { record, eligible: false, reason: 'Marked Do not send', renderedSubject, renderedBody };

  if (channel === 'whatsapp') {
    const headerUrl = recipientTemplateValues(criteria, record.mobile)?.header?.trim();
    if (headerUrl && !/^https:\/\/\S+$/i.test(headerUrl)) {
      return { record, eligible: false, reason: 'Header image link must start with https://', renderedSubject, renderedBody };
    }
    const unfilled = renderedBody.match(/\{\{\s*\d+\s*\}\}/);
    if (unfilled) {
      return { record, eligible: false, reason: 'No value for ' + unfilled[0].replace(/\s/g, ''), renderedSubject, renderedBody };
    }
    if (!record.mobile || !record.mobile.trim()) {
      return { record, eligible: false, reason: 'Missing mobile number', renderedSubject, renderedBody };
    }
    if (!isValidMobile(record.mobile)) {
      return { record, eligible: false, reason: 'Invalid mobile number', renderedSubject, renderedBody };
    }
    const phone = normalizeMobile(record.mobile);
    if (seen.has(phone)) {
      return { record, eligible: false, reason: 'Duplicate mobile', renderedSubject, renderedBody };
    }
    if (record.whatsappConsent && !record.whatsappOptOut) seen.add(phone);
    if (record.whatsappOptOut || !record.whatsappConsent) {
      return { record, eligible: false, reason: record.whatsappOptOut ? 'WhatsApp opted out' : 'No WhatsApp consent saved for this number', renderedSubject, renderedBody };
    }
  } else {
    if (!record.email || !record.email.trim()) {
      return { record, eligible: false, reason: 'Missing email address', renderedSubject, renderedBody };
    }
    if (!isValidEmail(record.email)) {
      return { record, eligible: false, reason: 'Invalid email address', renderedSubject, renderedBody };
    }
    if (record.emailOptOut || !record.emailConsent) {
      return { record, eligible: false, reason: 'Email opted out / no consent', renderedSubject, renderedBody };
    }
  }

  return { record, eligible: true, renderedSubject, renderedBody };
}

export async function previewCampaignDraft(input: {
  channel: 'whatsapp' | 'email';
  templateId: string;
  audienceSources?: AudienceFilterCriteria['audienceSources'];
  filterCriteria: AudienceFilterCriteria;
  selectionMode?: 'all_filtered' | 'manual';
  selectedContactKeys?: string[];
  excludedContactKeys?: string[];
}) {
  const prisma = getPrisma();
  const template = await prisma.messageTemplate.findUnique({ where: { id: input.templateId } });
  if (!template) {
    throw new Error('Selected template not found');
  }
  if (template.channel !== input.channel) {
    throw new Error(`Template channel (${template.channel}) does not match selected channel (${input.channel})`);
  }

  const mergedCriteria: AudienceFilterCriteria = {
    ...input.filterCriteria,
    date: input.filterCriteria?.date || new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }),
    audienceSources: input.audienceSources || input.filterCriteria?.audienceSources || ['all_students'],
  };

  const [filteredRes, selectedRecords] = await Promise.all([
    queryFilteredAudience(mergedCriteria, { fetchAll: false }),
    resolveSelectedRecipients(
      mergedCriteria,
      input.selectionMode || 'all_filtered',
      input.selectedContactKeys,
      input.excludedContactKeys
    ),
  ]);

  let validMobileCount = 0;
  let validEmailCount = 0;
  let missingContactCount = 0;
  let ineligibleCount = 0;
  let eligibleCount = 0;

  const seen = new Set<string>();
  const evaluated = selectedRecords.map((rec) => {
    if (rec.hasValidMobile) validMobileCount++;
    if (rec.hasValidEmail) validEmailCount++;

    const ev = evaluateRecipientForChannel(rec, input.channel, template, mergedCriteria, seen);
    if (!ev.eligible) {
      ineligibleCount++;
      if (ev.reason?.startsWith('Missing')) missingContactCount++;
    } else {
      eligibleCount++;
    }
    return ev;
  });

  const samplePreviews = evaluated.slice(0, 25).map((ev) => ({
    contactKey: ev.record.contactKey,
    studentId: ev.record.studentId,
    studentName: ev.record.studentName,
    course: ev.record.course,
    city: ev.record.city,
    mobile: ev.record.mobile,
    email: ev.record.email,
    registrationId: ev.record.registrationId,
    orderId: ev.record.orderId,
    enrollmentStatus: ev.record.enrollmentStatus,
    eligible: ev.eligible,
    ineligibleReason: ev.reason || null,
    subject: ev.renderedSubject,
    messageContent: ev.renderedBody,
  }));

  return {
    channel: input.channel,
    template,
    totalFilteredStudents: filteredRes.total,
    selectedStudents: selectedRecords.length,
    validMobileNumbers: validMobileCount,
    validEmailAddresses: validEmailCount,
    missingContactDetails: missingContactCount,
    ineligibleRecipients: ineligibleCount,
    eligibleRecipients: eligibleCount,
    samplePreviews,
  };
}

export async function createCampaign(input: CreateCampaignInput) {
  const prisma = getPrisma();
  const template = await prisma.messageTemplate.findUnique({ where: { id: input.templateId } });
  if (!template) {
    throw new Error('Selected template not found');
  }
  if (template.channel !== input.channel) {
    throw new Error(`Template channel (${template.channel}) does not match selected channel (${input.channel})`);
  }

  const mergedCriteria: AudienceFilterCriteria = {
    ...input.filterCriteria,
    date: input.filterCriteria?.date || new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }),
    audienceSources: input.audienceSources || input.filterCriteria?.audienceSources || ['all_students'],
  };

  const selectedRecords = await resolveSelectedRecipients(
    mergedCriteria,
    input.selectionMode || 'all_filtered',
    input.selectedContactKeys,
    input.excludedContactKeys
  );

  const seen = new Set<string>();
  const evaluated = selectedRecords.map((rec) =>
    evaluateRecipientForChannel(rec, input.channel, template, mergedCriteria, seen)
  );

  const eligibleCount = evaluated.filter((e) => e.eligible).length;
  const skippedCount = evaluated.length - eligibleCount;

  const campaign = await prisma.campaign.create({
    data: {
      campaignName: input.campaignName.trim(),
      channel: input.channel,
      templateId: template.id,
      audienceSource: mergedCriteria.audienceSources as any,
      filterCriteria: mergedCriteria as any,
      selectionMode: input.selectionMode || 'all_filtered',
      selectedContactKeys: (input.selectedContactKeys || []) as any,
      excludedContactKeys: (input.excludedContactKeys || []) as any,
      totalRecipients: evaluated.length,
      sentCount: 0,
      deliveredCount: 0,
      failedCount: skippedCount,
      pendingCount: eligibleCount,
      campaignStatus: 'Draft',
      createdById: input.createdById || null,
    },
  });

  if (evaluated.length > 0) {
    await prisma.campaignRecipient.createMany({
      data: evaluated.map((ev) => ({
        campaignId: campaign.id,
        contactKey: ev.record.contactKey,
        studentId: ev.record.studentId,
        studentName: ev.record.studentName,
        email: ev.record.email,
        mobile: ev.record.mobile,
        course: ev.record.course,
        city: ev.record.city,
        registrationId: ev.record.registrationId,
        orderId: ev.record.orderId,
        enrollmentStatus: ev.record.enrollmentStatus,
        messageSubject: ev.renderedSubject,
        messageContent: ev.renderedBody,
        deliveryStatus: ev.eligible ? 'pending' : 'skipped',
        errorMessage: ev.reason || null,
      })),
      skipDuplicates: true,
    });
  }

  await prisma.campaignLog.create({
    data: {
      campaignId: campaign.id,
      eventType: 'created',
      response: {
        totalRecipients: evaluated.length,
        eligibleCount,
        skippedCount,
      } as any,
    },
  });

  return prisma.campaign.findUnique({
    where: { id: campaign.id },
    include: { template: true },
  });
}

export async function previewCampaignById(campaignId: string) {
  const prisma = getPrisma();
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: { template: true },
  });
  if (!campaign) return null;

  const recipients = await prisma.campaignRecipient.findMany({
    where: { campaignId },
    orderBy: { createdAt: 'asc' },
  });

  const filterCriteria = (campaign.filterCriteria || {}) as AudienceFilterCriteria;
  const filteredRes = await queryFilteredAudience(filterCriteria, { fetchAll: false });

  let validMobileNumbers = 0;
  let validEmailAddresses = 0;
  let missingContactDetails = 0;
  let ineligibleRecipients = 0;
  let eligibleRecipients = 0;

  for (const r of recipients) {
    if (isValidMobile(r.mobile)) validMobileNumbers++;
    if (isValidEmail(r.email)) validEmailAddresses++;
    if (r.deliveryStatus === 'skipped') {
      ineligibleRecipients++;
      if (r.errorMessage?.startsWith('Missing')) missingContactDetails++;
    } else {
      eligibleRecipients++;
    }
  }

  return {
    campaignId: campaign.id,
    campaignName: campaign.campaignName,
    channel: campaign.channel,
    template: campaign.template,
    totalFilteredStudents: filteredRes.total,
    selectedStudents: recipients.length,
    validMobileNumbers,
    validEmailAddresses,
    missingContactDetails,
    ineligibleRecipients,
    eligibleRecipients,
    samplePreviews: recipients.slice(0, 25).map((r: any) => ({
      contactKey: r.contactKey,
      studentId: r.studentId,
      studentName: r.studentName,
      course: r.course,
      city: r.city,
      mobile: r.mobile,
      email: r.email,
      registrationId: r.registrationId,
      orderId: r.orderId,
      enrollmentStatus: r.enrollmentStatus,
      eligible: r.deliveryStatus !== 'skipped',
      ineligibleReason: r.errorMessage,
      subject: r.messageSubject,
      messageContent: r.messageContent,
    })),
  };
}

export async function sendCampaign(campaignId: string, scheduledAt?: string) {
  const prisma = getPrisma();
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return null;

  if (scheduledAt) {
    const schedDate = new Date(scheduledAt);
    if (!Number.isNaN(schedDate.getTime()) && schedDate.getTime() > Date.now()) {
      const updated = await prisma.campaign.update({
        where: { id: campaignId },
        data: {
          campaignStatus: 'Scheduled',
          scheduledAt: schedDate,
        },
      });
      await prisma.campaignLog.create({
        data: {
          campaignId,
          eventType: 'scheduled',
          response: { scheduledAt: schedDate.toISOString() } as any,
        },
      });
      return updated;
    }
  }

  const updated = await prisma.campaign.update({
    where: { id: campaignId },
    data: {
      campaignStatus: 'Queued',
      scheduledAt: null,
    },
  });

  await prisma.campaignLog.create({
    data: {
      campaignId,
      eventType: 'queued',
      response: { queuedAt: new Date().toISOString() } as any,
    },
  });

  await enqueueCampaignJob(campaignId);
  return updated;
}

export async function pauseCampaign(campaignId: string) {
  const prisma = getPrisma();
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return null;

  const updated = await prisma.campaign.update({
    where: { id: campaignId },
    data: { campaignStatus: 'Paused' },
  });
  await prisma.campaignLog.create({
    data: { campaignId, eventType: 'paused', response: {} as any },
  });
  return updated;
}

export async function resumeCampaign(campaignId: string) {
  const prisma = getPrisma();
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return null;

  const updated = await prisma.campaign.update({
    where: { id: campaignId },
    data: { campaignStatus: 'Queued' },
  });
  await prisma.campaignLog.create({
    data: { campaignId, eventType: 'resumed', response: {} as any },
  });
  await enqueueCampaignJob(campaignId);
  return updated;
}

export async function retryCampaignFailed(campaignId: string) {
  const prisma = getPrisma();
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return null;

  const resetRes = await prisma.campaignRecipient.updateMany({
    where: {
      campaignId,
      deliveryStatus: 'failed',
      OR: [{ errorMessage: null }, { errorMessage: { not: UNCERTAIN } }],
    },
    data: {
      deliveryStatus: 'pending',
      errorMessage: null,
    },
  });

  await recalculateCampaignStats(campaignId);

  if (resetRes.count > 0) {
    await prisma.campaign.update({
      where: { id: campaignId },
      data: { campaignStatus: 'Queued' },
    });
    await prisma.campaignLog.create({
      data: {
        campaignId,
        eventType: 'retry_queued',
        response: { retriedCount: resetRes.count } as any,
      },
    });
    await enqueueCampaignJob(campaignId);
  }

  return {
    retriedCount: resetRes.count,
    campaign: await prisma.campaign.findUnique({ where: { id: campaignId } }),
  };
}

export async function getCampaignReport(
  campaignId: string,
  options?: { status?: string; search?: string; page?: number; limit?: number }
) {
  const prisma = getPrisma();
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: {
      template: true,
      createdBy: { select: { firstName: true, lastName: true, email: true } },
    },
  });
  if (!campaign) return null;

  const page = Math.max(1, Number(options?.page || 1));
  const limit = Math.max(1, Math.min(200, Number(options?.limit || 50)));
  const skip = (page - 1) * limit;

  const where: any = { campaignId };
  const clickLogs = await prisma.campaignLog.findMany({
    where: { campaignId, eventType: 'button_click' },
    orderBy: { createdAt: 'asc' },
    select: { recipientId: true, response: true, createdAt: true },
  });
  // Latest click per recipient, and how often each button was pressed.
  const lastClick = new Map<string, { button: string; at: string }>();
  const buttonCounts: Record<string, number> = {};
  for (const log of clickLogs) {
    const r = (log.response || {}) as any;
    if (!log.recipientId || !r.button) continue;
    lastClick.set(log.recipientId, { button: String(r.button), at: String(r.at || log.createdAt.toISOString()) });
  }
  for (const c of lastClick.values()) buttonCounts[c.button] = (buttonCounts[c.button] || 0) + 1;
  const clickedIds = Array.from(lastClick.keys());
  if (options?.status === 'clicked') where.id = { in: clickedIds };
  else if (options?.status === 'not_clicked') where.id = { notIn: clickedIds };
  else if (options?.status?.startsWith('button:')) {
    const name = options.status.slice(7);
    where.id = { in: clickedIds.filter(id => lastClick.get(id)?.button === name) };
  } else if (options?.status && options.status !== 'all') {
    where.deliveryStatus = options.status;
  }
  if (options?.search && options.search.trim()) {
    const q = options.search.trim();
    where.OR = [
      { studentName: { contains: q } },
      { email: { contains: q } },
      { mobile: { contains: q } },
      { registrationId: { contains: q } },
    ];
  }

  const [recipients, totalRecipientsFiltered, logs] = await Promise.all([
    prisma.campaignRecipient.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      skip,
      take: limit,
    }),
    prisma.campaignRecipient.count({ where }),
    prisma.campaignLog.findMany({
      where: { campaignId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
  ]);

  return {
    campaign,
    recipients: recipients.map(r => ({ ...r, buttonClick: lastClick.get(r.id) ?? null })),
    buttonClicks: { total: lastClick.size, byButton: buttonCounts },
    pagination: {
      total: totalRecipientsFiltered,
      page,
      limit,
      totalPages: Math.ceil(totalRecipientsFiltered / limit),
    },
    logs,
  };
}

export async function listCampaigns(options?: {
  channel?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const prisma = getPrisma();
  const page = Math.max(1, Number(options?.page || 1));
  const limit = Math.max(1, Math.min(100, Number(options?.limit || 20)));
  const skip = (page - 1) * limit;

  const where: any = {};
  if (options?.channel && options.channel !== 'all') {
    where.channel = options.channel;
  }
  if (options?.status && options.status !== 'all') {
    where.campaignStatus = options.status;
  }
  if (options?.search && options.search.trim()) {
    where.campaignName = { contains: options.search.trim() };
  }

  const [items, total] = await Promise.all([
    prisma.campaign.findMany({
      where,
      include: {
        template: { select: { id: true, name: true, category: true } },
        createdBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.campaign.count({ where }),
  ]);

  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getDashboardStats() {
  const prisma = getPrisma();
  const campaigns = await prisma.campaign.findMany({
    include: { template: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
  });

  let totalRecipients = 0;
  let whatsappSent = 0;
  let emailsSent = 0;
  let deliveredMessages = 0;
  let failedMessages = 0;
  let pendingMessages = 0;

  const statusBreakdown: Record<string, number> = {};
  const dateMap = new Map<
    string,
    { date: string; whatsapp: number; email: number; delivered: number; failed: number }
  >();

  for (const c of campaigns) {
    totalRecipients += c.totalRecipients;
    if (c.channel === 'whatsapp') whatsappSent += c.sentCount;
    if (c.channel === 'email') emailsSent += c.sentCount;
    deliveredMessages += c.deliveredCount;
    failedMessages += c.failedCount;
    pendingMessages += c.pendingCount;

    statusBreakdown[c.campaignStatus] = (statusBreakdown[c.campaignStatus] || 0) + 1;

    const dayKey = new Date(c.createdAt).toISOString().slice(0, 10);
    const entry = dateMap.get(dayKey) || {
      date: dayKey,
      whatsapp: 0,
      email: 0,
      delivered: 0,
      failed: 0,
    };
    if (c.channel === 'whatsapp') entry.whatsapp += c.sentCount;
    if (c.channel === 'email') entry.email += c.sentCount;
    entry.delivered += c.deliveredCount;
    entry.failed += c.failedCount;
    dateMap.set(dayKey, entry);
  }

  return {
    kpis: {
      totalCampaigns: campaigns.length,
      totalRecipients,
      whatsappMessagesSent: whatsappSent,
      emailsSent,
      deliveredMessages,
      failedMessages,
      pendingMessages,
    },
    channelSummary: {
      whatsapp: {
        campaigns: campaigns.filter((c: any) => c.channel === 'whatsapp').length,
        sent: whatsappSent,
        delivered: campaigns
          .filter((c: any) => c.channel === 'whatsapp')
          .reduce((acc: number, c: any) => acc + c.deliveredCount, 0),
        failed: campaigns
          .filter((c: any) => c.channel === 'whatsapp')
          .reduce((acc: number, c: any) => acc + c.failedCount, 0),
      },
      email: {
        campaigns: campaigns.filter((c: any) => c.channel === 'email').length,
        sent: emailsSent,
        delivered: campaigns
          .filter((c: any) => c.channel === 'email')
          .reduce((acc: number, c: any) => acc + c.deliveredCount, 0),
        failed: campaigns
          .filter((c: any) => c.channel === 'email')
          .reduce((acc: number, c: any) => acc + c.failedCount, 0),
      },
    },
    statusBreakdown,
    dateReports: Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    recentCampaigns: campaigns.slice(0, 8),
  };
}

export async function processWhatsappWebhookEvent(payload: any) {
  const prisma = getPrisma();
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  let updatedCount = 0;

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const statuses = Array.isArray(change?.value?.statuses) ? change.value.statuses : [];
      for (const st of statuses) {
        const providerId = st?.id;
        const statusValue = st?.status;
        if (!providerId || !statusValue) continue;

        const recipient = await prisma.campaignRecipient.findFirst({
          where: { providerMessageId: providerId },
        });
        if (!recipient) continue;

        let nextStatus = recipient.deliveryStatus;
        if (statusValue === 'delivered' || statusValue === 'read') nextStatus = 'delivered';
        else if (statusValue === 'sent') nextStatus = 'sent';
        else if (statusValue === 'failed') nextStatus = 'failed';

        await prisma.campaignRecipient.update({
          where: { id: recipient.id },
          data: {
            deliveryStatus: nextStatus,
            ...(nextStatus === 'delivered' ? { deliveredAt: new Date() } : {}),
            ...(nextStatus === 'failed'
              ? { errorMessage: st?.errors?.[0]?.title || 'Provider delivery failed' }
              : {}),
          },
        });

        await prisma.campaignLog.create({
          data: {
            campaignId: recipient.campaignId,
            recipientId: recipient.id,
            eventType: `webhook_${statusValue}`,
            response: st as any,
          },
        });

        await recalculateCampaignStats(recipient.campaignId);
        updatedCount++;
      }
    }
  }

  return { updatedCount };
}

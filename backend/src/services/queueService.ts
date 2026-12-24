import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { getPrisma } from '../config/db.js';
import { env } from '../config/env.js';
import { getDecryptedSettings } from './settingsService.js';
import { sendEmailMessage, sendWhatsAppMessage } from './messagingService.js';
import { getSavedFlows } from './buttonReplies.js';
import { doNotSendCheck } from './audienceService.js';
import { getLearned, payloadFor } from './flowStarts.js';
import { recipientTemplateValues, renderTemplateText } from '../utils/validators.js';

const QUEUE_NAME = 'fastmessage-campaigns';
const activeCampaignWorkers = new Set<string>();
const pendingReruns = new Set<string>();
let schedulerTimer: NodeJS.Timeout | null = null;
let bullQueue: Queue | null = null;
let bullWorker: Worker | null = null;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function recalculateCampaignStats(campaignId: string) {
  const prisma = getPrisma();
  const grouped = await prisma.campaignRecipient.groupBy({
    by: ['deliveryStatus'],
    where: { campaignId },
    _count: { _all: true },
  });

  const counts: Record<string, number> = {};
  for (const g of grouped) {
    counts[g.deliveryStatus] = g._count._all;
  }

  const sent = (counts.sent || 0) + (counts.delivered || 0);
  const delivered = counts.delivered || 0;
  const failed = (counts.failed || 0) + (counts.skipped || 0);
  const pending = (counts.pending || 0) + (counts.queued || 0) + (counts.sending || 0);
  const total = sent + failed + pending;

  const current = await prisma.campaign.findUnique({ where: { id: campaignId } });
  let nextStatus = current?.campaignStatus || 'Running';

  if (current?.campaignStatus !== 'Paused') {
    if (pending === 0 && total > 0) {
      nextStatus = failed > 0 && sent > 0 ? 'Completed with Errors' : failed === total ? 'Failed' : 'Completed';
    } else if (pending === 0 && total === 0) {
      nextStatus = 'Completed';
    }
  }

  await prisma.campaign.update({
    where: { id: campaignId },
    data: {
      totalRecipients: total,
      sentCount: sent,
      deliveredCount: delivered,
      failedCount: failed,
      pendingCount: pending,
      campaignStatus: nextStatus,
      ...(pending === 0 ? { completedAt: new Date() } : {}),
    },
  });
}

export async function processCampaignQueueJob(campaignId: string) {
  if (activeCampaignWorkers.has(campaignId)) {
    // A retry can arrive while the previous run is finishing its rate-limit delay.
    pendingReruns.add(campaignId);
    return;
  }
  activeCampaignWorkers.add(campaignId);

  const prisma = getPrisma();
  try {
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      include: { template: true },
    });
    if (!campaign) return;
    if (campaign.campaignStatus === 'Paused') return;

    await prisma.campaign.update({
      where: { id: campaignId },
      data: {
        campaignStatus: 'Running',
        startedAt: campaign.startedAt || new Date(),
      },
    });

    const settings = await getDecryptedSettings();
    const ratePerSec =
      campaign.channel === 'whatsapp'
        ? Math.max(1, settings.whatsappRateLimitPerSec || 10)
        : Math.max(1, settings.emailRateLimitPerSec || 10);
    const delayMs = Math.max(20, Math.floor(1000 / ratePerSec));

    // What Teleobi itself put behind a button that started this flow, else the saved keyword in lower case.
    const flowId = (campaign.filterCriteria as any)?.teleobiFlowId;
    const flowKeyword = flowId
      ? payloadFor(await getLearned(), flowId) ?? (await getSavedFlows()).find(f => f.id === flowId)?.name.trim().toLowerCase()
      : undefined;

    const pendingRecipients = await prisma.campaignRecipient.findMany({
      where: {
        campaignId,
        deliveryStatus: { in: ['pending', 'queued'] },
      },
      orderBy: { createdAt: 'asc' },
    });

    for (const recipient of pendingRecipients) {
      // Check pause status before each send
      const latestCampaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { campaignStatus: true },
      });
      if (!latestCampaign || latestCampaign.campaignStatus === 'Paused') {
        break;
      }

      // A campaign can be picked up by multiple schedulers or Redis workers.
      const claim = await prisma.campaignRecipient.updateMany({
        where: { id: recipient.id, deliveryStatus: { in: ['pending', 'queued'] }, retryCount: recipient.retryCount },
        data: { deliveryStatus: 'sending' },
      });
      if (!claim.count) continue;

      let attempt = 0;
      let result: Awaited<ReturnType<typeof sendWhatsAppMessage>> = {
        success: false,
        errorMessage: 'Not attempted',
      };

      // Checked again here, because the mark can be added after the campaign was made.
      const marked = (await doNotSendCheck())(recipient);

      while (attempt < 3) {
        attempt++;
        if (marked) {
          result = { success: false, errorMessage: 'Marked Do not send' };
          break;
        }
        if (campaign.channel === 'whatsapp') {
          const preferences = await prisma.recipientPreference.findMany({
            where: { OR: [
              { contactKey: recipient.contactKey },
              ...(recipient.studentId ? [{ studentId: recipient.studentId }] : []),
            ] },
          });
          const template = await prisma.messageTemplate.findUnique({
            where: { id: campaign.templateId || '' },
          });
          const consent = preferences.length > 0 && preferences.every(p => p.whatsappConsent && !p.whatsappOptOut);
          if (!consent || template?.status !== 'Approved' || template.channel !== 'whatsapp' ||
              template.updatedAt > campaign.createdAt) {
            result = { success: false, errorMessage: !consent ? 'No current consent' : 'Template changed or unapproved' };
            break;
          }
          const fields = campaign.filterCriteria as Record<string, string>;
          result = await sendWhatsAppMessage({
            notification: {
              manualReplyAt: campaign.selectionMode === 'manual' && campaign.totalRecipients === 1 &&
                !campaign.scheduledAt ? fields.lastInboundAt : undefined,
              eventId: recipient.id, approved: true, consent, templateBody: template.messageBody,
              fields: {
                student_name: recipient.studentName, course: recipient.course, city: recipient.city,
                registration_id: recipient.registrationId, order_id: recipient.orderId, email: recipient.email,
                enrollment_status: recipient.enrollmentStatus, date: fields.date, amount: fields.amount,
                custom_message: fields.customMessage,
                teleobi_flow_id: fields.teleobiFlowId,
                teleobi_flow_keyword: flowKeyword,
                header_url: recipientTemplateValues(campaign.filterCriteria as any, recipient.mobile)?.header,
                header_format: recipientTemplateValues(campaign.filterCriteria as any, recipient.mobile)?.header_format,
                ...Object.fromEntries(Object.entries(recipientTemplateValues(campaign.filterCriteria as any, recipient.mobile) || {})
                  .filter(([slot]) => /^\d+$/.test(slot))
                  .map(([slot, value]) => [slot, renderTemplateText('{{' + slot + '}}', {
                    studentName: recipient.studentName, email: recipient.email, mobile: recipient.mobile,
                    course: recipient.course, city: recipient.city, registrationId: recipient.registrationId,
                    orderId: recipient.orderId, enrollmentStatus: recipient.enrollmentStatus,
                    date: fields.date, amount: fields.amount, customMessage: fields.customMessage,
                    templateValues: { [slot]: String(value) },
                  })])),
              },
            },
            toMobile: recipient.mobile || '',
            textBody: recipient.messageContent,
            templateName: template.whatsappTemplateName || template.providerTemplateId,
            languageCode: template.whatsappLanguage || 'en',
            variables: [
              recipient.studentName,
              recipient.course || 'Course',
              recipient.registrationId || '',
            ],
          });
        } else {
          const renderedHtml = campaign.template?.htmlBody
            ? renderTemplateText(campaign.template.htmlBody, {
                studentName: recipient.studentName,
                email: recipient.email,
                mobile: recipient.mobile,
                course: recipient.course,
                city: recipient.city,
                registrationId: recipient.registrationId,
                orderId: recipient.orderId,
                enrollmentStatus: recipient.enrollmentStatus,
              })
            : null;

          const attachments = Array.isArray(campaign.template?.attachments)
            ? (campaign.template?.attachments as any[])
            : undefined;

          result = await sendEmailMessage({
            toEmail: recipient.email || '',
            subject: recipient.messageSubject || campaign.template?.subject || campaign.campaignName,
            textBody: recipient.messageContent,
            htmlBody: renderedHtml,
            attachments,
          });
        }

        if (result.success || !result.isTemporaryError) {
          break;
        }
        await sleep(attempt * 300);
      }

      if (result.success) {
        const now = new Date();
        // Mark sent (and delivered immediately in sandbox/SMTP accepted mode when applicable)
        const markDelivered =
          campaign.channel === 'email' || settings.whatsappProvider === 'sandbox' || result.delivered === true;
        await prisma.campaignRecipient.update({
          where: { id: recipient.id },
          data: {
            deliveryStatus: markDelivered ? 'delivered' : 'sent',
            providerMessageId: result.providerMessageId || null,
            errorMessage: null,
            retryCount: recipient.retryCount + (attempt - 1),
            sentAt: now,
            ...(markDelivered ? { deliveredAt: now } : {}),
          },
        });

        await prisma.campaignLog.create({
          data: {
            campaignId,
            recipientId: recipient.id,
            eventType: markDelivered ? 'delivered' : 'sent',
            response: (result.rawResponse || { providerMessageId: result.providerMessageId }) as any,
          },
        });
      } else {
        await prisma.campaignRecipient.update({
          where: { id: recipient.id },
          data: {
            deliveryStatus: 'failed',
            errorMessage: result.errorMessage || 'Delivery failed',
            retryCount: recipient.retryCount + attempt,
          },
        });

        await prisma.campaignLog.create({
          data: {
            campaignId,
            recipientId: recipient.id,
            eventType: 'failed',
            response: { error: result.errorMessage, raw: result.rawResponse } as any,
          },
        });
      }

      await recalculateCampaignStats(campaignId);
      await sleep(delayMs);
    }

    await recalculateCampaignStats(campaignId);
  } finally {
    activeCampaignWorkers.delete(campaignId);
    if (pendingReruns.delete(campaignId)) await enqueueCampaignJob(campaignId);
  }
}

export async function initQueueWorker() {
  if (env.redisUrl && !bullQueue) {
    try {
      const connection = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
      bullQueue = new Queue(QUEUE_NAME, { connection });
      bullWorker = new Worker(
        QUEUE_NAME,
        async (job) => {
          await processCampaignQueueJob(job.data.campaignId);
        },
        { connection, concurrency: 2 }
      );
      console.log('BullMQ + Redis worker initialized.');
    } catch (err) {
      console.warn('Redis unavailable, using built-in PostgreSQL background queue:', err);
      bullQueue = null;
    }
  }

  if (!schedulerTimer) {
    schedulerTimer = setInterval(async () => {
      try {
        const prisma = getPrisma();
        const dueCampaigns = await prisma.campaign.findMany({
          where: {
            campaignStatus: 'Scheduled',
            scheduledAt: { lte: new Date() },
          },
          select: { id: true },
        });
        for (const c of dueCampaigns) {
          await enqueueCampaignJob(c.id);
        }
      } catch {
        // Ignore transient polling errors
      }
    }, 15000);
  }
}

export async function enqueueCampaignJob(campaignId: string) {
  if (bullQueue) {
    await bullQueue.add('send-campaign', { campaignId }, { removeOnComplete: true });
    return;
  }
  setImmediate(() => {
    processCampaignQueueJob(campaignId).catch((err) => {
      console.error(`Campaign worker error (${campaignId}):`, err);
    });
  });
}

export async function stopQueueWorker() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  if (bullWorker) {
    await bullWorker.close();
    bullWorker = null;
  }
  if (bullQueue) {
    await bullQueue.close();
    bullQueue = null;
  }
}

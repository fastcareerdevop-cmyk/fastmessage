import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { createConnection } from 'mariadb';
import { dbConfig, getPrisma } from '../config/db.js';
import { env } from '../config/env.js';
import type { CampaignRecipient } from '@prisma/client';
import { getDecryptedSettings } from './settingsService.js';
import { sendEmailMessage, sendWhatsAppMessage } from './messagingService.js';
import { getSavedFlows } from './buttonReplies.js';
import { doNotSendCheck } from './audienceService.js';
import { getLearned, payloadFor } from './flowStarts.js';
import { recipientTemplateValues, renderTemplateText } from '../utils/validators.js';

const QUEUE_NAME = 'fastmessage-campaigns';
const activeCampaignWorkers = new Set<string>();
const pendingReruns = new Set<string>();
// True once the server is shutting down: no new message is started.
let stopping = false;
let schedulerTimer: NodeJS.Timeout | null = null;
let bullQueue: Queue | null = null;
let bullWorker: Worker | null = null;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Teleobi takes 200 calls a minute for everything together, so WhatsApp campaigns share 3 messages a second.
const TELEOBI_PER_SEC = 3;
const PARALLEL = 4;
const STATS_EVERY = 2000;
const LIMIT_PAUSE = 20000;
// A campaign left unfinished longer than this waits for the admin instead of going on by itself.
const RESUME_WITHIN = 6 * 3600000;
// Whether this message went out is not known, so Retry leaves it alone.
export const UNCERTAIN = 'The server restarted while this message was being sent, so it may have reached the student. It is not sent again.';

// When the next message may start, per channel, across all campaigns.
const nextStart: Record<string, number> = {};
async function takeTurn(channel: string, gap: number) {
  const at = Math.max(Date.now(), nextStart[channel] ?? 0);
  nextStart[channel] = at + gap;
  await sleep(at - Date.now());
}

// One server at a time sends a campaign. The database frees the lock by itself when that server dies.
async function lockCampaign(campaignId: string) {
  const connection = await createConnection(dbConfig());
  const lock = { lost: false, release: async () => { clearInterval(timer); await connection.end().catch(() => {}); } };
  connection.on('error', () => { lock.lost = true; });
  // Keeps the database from closing the quiet connection.
  const timer = setInterval(() => { connection.query('SELECT 1').catch(() => { lock.lost = true; }); }, 20000);
  try {
    const [row] = await connection.query('SELECT GET_LOCK(?, 0) AS ok', ['fm_send_' + campaignId]);
    if (Number(row.ok) === 1) return lock;
  } catch (err) {
    await lock.release();
    throw err;
  }
  await lock.release();
  return null;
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
      // Written only when it changes, so a Pause pressed at this moment is not undone.
      ...(nextStatus !== current?.campaignStatus ? { campaignStatus: nextStatus } : {}),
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
  let lock: Awaited<ReturnType<typeof lockCampaign>> = null;
  try {
    lock = await lockCampaign(campaignId);
    if (!lock) return; // another server is sending it
    const held = lock;
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      include: { template: true },
    });
    if (!campaign) return;
    if (campaign.campaignStatus === 'Paused') return;

    // Nobody else holds the lock, so these were cut off by a restart.
    const cut = await prisma.campaignRecipient.findMany({ where: { campaignId, deliveryStatus: 'sending' }, select: { id: true } });
    if (cut.length) {
      await prisma.campaignRecipient.updateMany({ where: { id: { in: cut.map((r) => r.id) }, deliveryStatus: 'sending' },
        data: { deliveryStatus: 'failed', errorMessage: UNCERTAIN } });
      await prisma.campaignLog.createMany({ data: cut.map((r) => ({ campaignId, recipientId: r.id, eventType: 'failed', response: { error: UNCERTAIN } })) });
    }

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
    const teleobi = campaign.channel === 'whatsapp' && settings.whatsappProvider === 'webhook';
    const gap = Math.ceil(1000 / (teleobi ? Math.min(ratePerSec, TELEOBI_PER_SEC) : ratePerSec));

    // What Teleobi itself put behind a button that started this flow, else the saved keyword in lower case.
    const flowId = (campaign.filterCriteria as any)?.teleobiFlowId;
    const flowKeyword = flowId
      ? payloadFor(await getLearned(), flowId) ?? (await getSavedFlows()).find(f => f.id === flowId)?.name.trim().toLowerCase()
      : undefined;

    let marks = { at: 0, check: null as Awaited<ReturnType<typeof doNotSendCheck>> | null };
    let statsAt = Date.now();
    let halted = false;
    const canSend = async () => {
      if (halted || stopping || held.lost) return false;
      const latest = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { campaignStatus: true } });
      if (!latest || latest.campaignStatus === 'Paused') halted = true;
      return !halted;
    };

    const sendOne = async (recipient: CampaignRecipient) => {
      if (!(await canSend())) return;
      await takeTurn(campaign.channel, gap);
      if (!(await canSend())) return;

      // A campaign can be picked up by multiple schedulers or Redis workers.
      const claim = await prisma.campaignRecipient.updateMany({
        where: { id: recipient.id, deliveryStatus: { in: ['pending', 'queued'] }, retryCount: recipient.retryCount },
        data: { deliveryStatus: 'sending' },
      });
      if (!claim.count) return;

      let attempt = 0;
      let result: Awaited<ReturnType<typeof sendWhatsAppMessage>> = {
        success: false,
        errorMessage: 'Not attempted',
      };

      // Checked again here, because the mark can be added after the campaign was made.
      if (!marks.check || Date.now() - marks.at > 15000) marks = { at: Date.now(), check: await doNotSendCheck() };
      const marked = marks.check!(recipient);

      let limited = 0;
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
              eventId: recipient.id, approved: true, consent, reuseChecks: true, templateBody: template.messageBody,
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

        // Teleobi refused because of too many calls: nothing was sent, so everyone waits and this one tries again.
        if (teleobi && !result.success && /\bHTTP 429\b/.test(result.errorMessage || '') && limited < 10) {
          limited++;
          attempt--;
          nextStart[campaign.channel] = Math.max(nextStart[campaign.channel] ?? 0, Date.now() + LIMIT_PAUSE);
          await takeTurn(campaign.channel, gap);
          if (await canSend()) continue;
          await prisma.campaignRecipient.update({ where: { id: recipient.id }, data: { deliveryStatus: 'pending' } });
          return;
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

      // Counting everyone after each message is slow in a large campaign.
      if (Date.now() - statsAt > STATS_EVERY) {
        statsAt = Date.now();
        await recalculateCampaignStats(campaignId);
      }
    };

    while (await canSend()) {
      const batch = await prisma.campaignRecipient.findMany({
        where: { campaignId, deliveryStatus: { in: ['pending', 'queued'] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 500,
      });
      if (!batch.length) break;
      const work = async () => {
        for (let next = batch.shift(); next && !halted && !stopping && !held.lost; next = batch.shift()) await sendOne(next);
      };
      // Wait for every message under way, also when one of them hits an error.
      const ended = await Promise.allSettled(Array.from({ length: PARALLEL }, work));
      const problem = ended.find((e) => e.status === 'rejected');
      if (problem) throw (problem as PromiseRejectedResult).reason;
    }

    await recalculateCampaignStats(campaignId);
  } finally {
    await lock?.release();
    activeCampaignWorkers.delete(campaignId);
    if (pendingReruns.delete(campaignId)) await enqueueCampaignJob(campaignId);
  }
}

// Goes on with campaigns that a restart cut off. The lock keeps one that is being sent by another server out of this.
async function resumeUnfinished() {
  const prisma = getPrisma();
  const open = await prisma.campaign.findMany({ where: { campaignStatus: { in: ['Running', 'Queued'] } }, select: { id: true, updatedAt: true } });
  for (const c of open) {
    if (activeCampaignWorkers.has(c.id)) continue;
    if (Date.now() - c.updatedAt.getTime() < RESUME_WITHIN) { await enqueueCampaignJob(c.id); continue; }
    // Old messages must not suddenly go out: the admin can press Resume.
    const paused = await prisma.campaign.updateMany({ where: { id: c.id, updatedAt: c.updatedAt }, data: { campaignStatus: 'Paused' } });
    if (paused.count) await prisma.campaignLog.create({ data: { campaignId: c.id, eventType: 'paused', response: { reason: 'Unfinished for a long time after a restart' } } });
  }
}

export async function initQueueWorker() {
  stopping = false;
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
        await resumeUnfinished();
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
  // Let the messages under way finish, so none is left in doubt.
  stopping = true;
  for (let i = 0; i < 75 && activeCampaignWorkers.size; i++) await sleep(200);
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

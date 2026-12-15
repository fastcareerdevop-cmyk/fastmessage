import { processCampaignQueueJob } from '../services/queueService.js';
import { createCampaign } from '../services/campaignService.js';
import { vi, describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { closeDatabase, getPrisma, initDatabase } from '../config/db.js';
import { setMessagingTransportOverride } from '../services/messagingService.js';

let app: ReturnType<typeof createApp>;
let authToken = '';
const testPreferences: string[] = [];
const createdCampaignIds: string[] = [];
const createdTemplateIds: string[] = [];

async function waitForCampaignFinish(campaignId: string, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await request(app)
      .get(`/api/campaigns/${campaignId}/report`)
      .set('Authorization', `Bearer ${authToken}`);
    const status = res.body?.campaign?.campaignStatus;
    if (
      status &&
      !['Queued', 'Running'].includes(status)
    ) {
      return res.body;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Campaign ${campaignId} did not finish within ${timeoutMs}ms`);
}

beforeAll(async () => {
  await initDatabase();
  app = createApp();

  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@fastcareers.in', password: 'Admin@123' });

  expect(loginRes.status).toBe(200);
  expect(loginRes.body.token).toBeTruthy();
  authToken = loginRes.body.token;
});

afterAll(async () => {
  setMessagingTransportOverride(null);
  const prisma = getPrisma();
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({ where: { id: { in: createdCampaignIds } } });
  }
  if (createdTemplateIds.length > 0) {
    await prisma.messageTemplate.deleteMany({ where: { id: { in: createdTemplateIds } } });
  }
  await prisma.recipientPreference.deleteMany({ where: { id: { in: testPreferences } } });
  await closeDatabase();
});

describe('Bulk WhatsApp & Email Campaign Management System', () => {
  it('enforces authentication and admin authorization on campaign routes', async () => {
    const res = await request(app).get('/api/campaigns/audience');
    expect(res.status).toBe(401);
  });

  it('Test 1: All Courses + All default filters returns paginated audience and metadata', async () => {
    const res = await request(app)
      .get('/api/campaigns/audience?page=1&limit=50')
      .set('Authorization', `Bearer ${authToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.total).toBeGreaterThanOrEqual(75);
    expect(res.body.items.length).toBe(50);
    expect(res.body.totalPages).toBeGreaterThanOrEqual(2);
    expect(res.body.meta.courses).toContain('CA Inter');
  });

  it('Test 2: CA Inter + Enrolled filter combination', async () => {
    const res = await request(app)
      .post('/api/campaigns/audience/filter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        course: 'CA Inter',
        enrollment: 'Enrolled',
        orderDate: 'All Dates',
        lectureBooking: 'All',
        studentName: '',
        mobile: '',
        city: '',
        attempt: 'All Attempts',
        page: 1,
        limit: 50,
      });

    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    for (const item of res.body.items) {
      expect(item.course).toBe('CA Inter');
      expect(item.enrollmentStatus).toBe('Enrolled');
    }
  });

  it('Test 3: Course + Order Date (Last 30 Days & Custom Date Range)', async () => {
    const res = await request(app)
      .post('/api/campaigns/audience/filter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        course: 'CA Inter',
        orderDate: 'Last 30 Days',
        page: 1,
        limit: 50,
      });

    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    const thirtyDaysAgo = Date.now() - 31 * 24 * 60 * 60 * 1000;
    for (const item of res.body.items) {
      expect(item.course).toBe('CA Inter');
      expect(item.orderDate).toBeTruthy();
      expect(new Date(item.orderDate).getTime()).toBeGreaterThanOrEqual(thirtyDaysAgo);
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const customRes = await request(app)
      .post('/api/campaigns/audience/filter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        orderDate: 'Custom Date Range',
        startDate: todayStr,
        endDate: todayStr,
      });
    expect(customRes.status).toBe(200);
    expect(customRes.body.total).toBeGreaterThan(0);
  });

  it('Test 4: Lecture Booked + City filter combination', async () => {
    const res = await request(app)
      .post('/api/campaigns/audience/filter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        lectureBooking: 'Booked',
        city: 'Indore',
      });

    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    for (const item of res.body.items) {
      expect(item.lectureBooking).toBe('Booked');
      expect(item.city).toBe('Indore');
    }
  });

  it('Test 5: Student Name (partial case-insensitive) + Mobile filter', async () => {
    const res = await request(app)
      .post('/api/campaigns/audience/filter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        studentName: 'rahul',
        mobile: '9826011001',
      });

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].studentName).toBe('Rahul Sharma');
  });

  it('Test 6: Course + Attempt + City (including multi-city)', async () => {
    const res = await request(app)
      .post('/api/campaigns/audience/filter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        course: 'CA Inter',
        attempt: '1st Attempt',
        cities: ['Indore', 'Mumbai'],
      });

    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    for (const item of res.body.items) {
      expect(item.course).toBe('CA Inter');
      expect(item.attempt).toBe('1st Attempt');
      expect(['Indore', 'Mumbai']).toContain(item.city);
    }
  });

  it('Test 7: All eight filters together (example scenario)', async () => {
    const res = await request(app)
      .post('/api/campaigns/audience/filter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        course: 'CA Inter',
        enrollment: 'Enrolled',
        orderDate: 'Last 30 Days',
        lectureBooking: 'Booked',
        studentName: 'Rahul',
        mobile: '',
        city: 'Indore',
        attempt: '1st Attempt',
        page: 1,
        limit: 50,
      });

    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThanOrEqual(2);
    for (const item of res.body.items) {
      expect(item.studentName.toLowerCase()).toContain('rahul');
      expect(item.course).toBe('CA Inter');
      expect(item.enrollmentStatus).toBe('Enrolled');
      expect(item.lectureBooking).toBe('Booked');
      expect(item.city).toBe('Indore');
      expect(item.attempt).toBe('1st Attempt');
    }
  });

  it('Test 8: No matching students returns empty array cleanly', async () => {
    const res = await request(app)
      .post('/api/campaigns/audience/filter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        studentName: 'NonExistentStudentXYZ999',
        city: 'Atlantis',
      });

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);
    expect(res.body.items).toEqual([]);
  });

  it('Test 9 & 10: Empty mobile numbers & invalid email addresses are flagged in preview', async () => {
    const waTpls = await request(app)
      .get('/api/campaigns/templates?channel=whatsapp')
      .set('Authorization', `Bearer ${authToken}`);
    expect(waTpls.status).toBe(200);
    const waTplId = waTpls.body.templates[0].id;

    // Priya Patel has empty mobile
    const waPreview = await request(app)
      .post('/api/campaigns/preview')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        channel: 'whatsapp',
        templateId: waTplId,
        filterCriteria: { studentName: 'Priya Patel' },
        selectionMode: 'all_filtered',
      });

    expect(waPreview.status).toBe(200);
    expect(waPreview.body.preview.missingContactDetails).toBeGreaterThanOrEqual(1);
    expect(waPreview.body.preview.ineligibleRecipients).toBeGreaterThanOrEqual(1);

    // Vikram Joshi has invalid-email-format
    const emTpls = await request(app)
      .get('/api/campaigns/templates?channel=email')
      .set('Authorization', `Bearer ${authToken}`);
    const emTplId = emTpls.body.templates[0].id;

    const emPreview = await request(app)
      .post('/api/campaigns/preview')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        channel: 'email',
        templateId: emTplId,
        filterCriteria: { studentName: 'Vikram Joshi' },
        selectionMode: 'all_filtered',
      });

    expect(emPreview.status).toBe(200);
    expect(emPreview.body.preview.ineligibleRecipients).toBeGreaterThanOrEqual(1);
  });

  it('Test 11: Duplicate students across multiple audience sources are deduplicated', async () => {
    const res = await request(app)
      .post('/api/campaigns/audience/filter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        audienceSources: [
          'registered_student',
          'enrolled_student',
          'job_candidates',
          'new_inquiries',
          'custom_audience',
        ],
        studentName: 'Rahul Sharma',
      });

    expect(res.status).toBe(200);
    // Rahul Sharma exists in Students, Job Candidates, and Custom Audience — must appear once!
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].sources.length).toBeGreaterThanOrEqual(2);
  });

  it('Test 12: Select All across multiple pages preserves all matching records (>50)', async () => {
    const waTpls = await request(app)
      .get('/api/campaigns/templates?channel=whatsapp')
      .set('Authorization', `Bearer ${authToken}`);
    const waTplId = waTpls.body.templates[0].id;

    const previewRes = await request(app)
      .post('/api/campaigns/preview')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        channel: 'whatsapp',
        templateId: waTplId,
        audienceSources: ['all_students'],
        filterCriteria: { page: 1, limit: 25 },
        selectionMode: 'all_filtered',
      });

    expect(previewRes.status).toBe(200);
    expect(previewRes.body.preview.totalFilteredStudents).toBeGreaterThan(50);
    expect(previewRes.body.preview.selectedStudents).toBe(
      previewRes.body.preview.totalFilteredStudents
    );
  });

  it('Test 13, 15, 16: WhatsApp sending, failed message retry, and campaign report generation', async () => {
    // Create dedicated WhatsApp template
    const tplRes = await request(app)
      .post('/api/campaigns/templates')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Vitest WhatsApp Template',
        channel: 'whatsapp',
        category: 'Transactional',
        messageBody: 'Hello {{student_name}}, your {{course}} status is {{enrollment_status}}.',
        whatsappTemplateName: 'vitest_tpl',
        status: 'Approved',
      });
    expect(tplRes.status).toBe(201);
    const tplId = tplRes.body.template.id;
    createdTemplateIds.push(tplId);

    const prisma = getPrisma();
    const students = await prisma.student.findMany({
      where: { email: { in: ['rahul.sharma@example.com', 'rahul.verma@example.com'] } },
    });
    for (const student of students) {
      const pref = await prisma.recipientPreference.create({
        data: { contactKey: 'student:' + student.id, studentId: student.id, whatsappConsent: true },
      });
      testPreferences.push(pref.id);
    }

    // Force failure on 1st attempt for Rahul Verma, succeed for Rahul Sharma
    let failVermaOnce = true;
    setMessagingTransportOverride({
      sendWhatsApp: async (payload) => {
        if (failVermaOnce && payload.toMobile.endsWith('9826011002')) {
          failVermaOnce = false;
          return {
            success: false,
            errorMessage: 'Simulated permanent failure for retry test',
            isTemporaryError: false,
          };
        }
        return {
          success: true,
          providerMessageId: `wamid.test.${payload.toMobile}`,
          rawResponse: { ok: true },
        };
      },
    });

    const createRes = await request(app)
      .post('/api/campaigns')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        campaignName: 'Vitest WA Campaign',
        channel: 'whatsapp',
        templateId: tplId,
        audienceSources: ['enrolled_student'],
        filterCriteria: {
          course: 'CA Inter',
          enrollment: 'Enrolled',
          city: 'Indore',
          studentName: 'Rahul',
        },
        selectionMode: 'all_filtered',
      });
    expect(createRes.status).toBe(201);
    const campaignId = createRes.body.campaign.id;
    createdCampaignIds.push(campaignId);

    const sendRes = await request(app)
      .post(`/api/campaigns/${campaignId}/send`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({});
    expect(sendRes.status).toBe(200);

    const reportAfterSend = await waitForCampaignFinish(campaignId);
    expect(reportAfterSend.campaign.failedCount).toBe(1);
    expect(reportAfterSend.campaign.sentCount).toBeGreaterThanOrEqual(1);
    expect(reportAfterSend.recipients.some((r: any) => r.messageContent.includes('Rahul Sharma'))).toBe(
      true
    );

    // Retry failed message
    const retryRes = await request(app)
      .post(`/api/campaigns/${campaignId}/retry`)
      .set('Authorization', `Bearer ${authToken}`);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.retriedCount).toBe(1);

    const reportAfterRetry = await waitForCampaignFinish(campaignId);
    expect(reportAfterRetry.campaign.failedCount).toBe(0);
    expect(reportAfterRetry.campaign.campaignStatus).toBe('Completed');

    // Simulate WhatsApp delivery webhook
    const targetRecipient = reportAfterRetry.recipients.find((r: any) =>
      r.providerMessageId?.startsWith('wamid.test.')
    );
    const webhookRes = await request(app)
      .post('/api/campaigns/webhooks/whatsapp')
      .send({
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [{ id: targetRecipient.providerMessageId, status: 'delivered' }],
                },
              },
            ],
          },
        ],
      });
    expect(webhookRes.status).toBe(200);
    expect(webhookRes.body.updatedCount).toBe(1);
  });

  it('Test 14: Email sending & variable replacement', async () => {
    const emTpls = await request(app)
      .get('/api/campaigns/templates?channel=email')
      .set('Authorization', `Bearer ${authToken}`);
    const emTplId = emTpls.body.templates[0].id;

    const sentEmails: Array<{ to: string; subject: string; body: string }> = [];
    setMessagingTransportOverride({
      sendEmail: async (payload) => {
        sentEmails.push({
          to: payload.toEmail,
          subject: payload.subject,
          body: payload.textBody,
        });
        return { success: true, providerMessageId: `email.test.${Date.now()}` };
      },
    });

    const createRes = await request(app)
      .post('/api/campaigns')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        campaignName: 'Vitest Email Campaign',
        channel: 'email',
        templateId: emTplId,
        filterCriteria: { studentName: 'Rahul Sharma' },
        selectionMode: 'all_filtered',
      });
    expect(createRes.status).toBe(201);
    const campaignId = createRes.body.campaign.id;
    createdCampaignIds.push(campaignId);

    await request(app)
      .post(`/api/campaigns/${campaignId}/send`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({});

    const report = await waitForCampaignFinish(campaignId);
    expect(report.campaign.campaignStatus).toBe('Completed');
    expect(sentEmails.length).toBe(1);
    expect(sentEmails[0].to).toBe('rahul.sharma@example.com');
    expect(sentEmails[0].body).toContain('Rahul Sharma');
    expect(sentEmails[0].body).toContain('CA Inter');
  });

  it('supports Excel export, dashboard KPIs, and masked communication settings', async () => {
    const exportRes = await request(app)
      .post('/api/campaigns/audience/export')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ filterCriteria: { city: 'Indore' } });
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    const dashRes = await request(app)
      .get('/api/campaigns/dashboard')
      .set('Authorization', `Bearer ${authToken}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.kpis.totalCampaigns).toBeGreaterThanOrEqual(2);

    const settingsRes = await request(app)
      .get('/api/campaigns/settings')
      .set('Authorization', `Bearer ${authToken}`);
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body.settings).not.toHaveProperty('whatsappWebhookUrl');
    expect(settingsRes.body.settings).not.toHaveProperty('whatsappWebhookVerifyToken');
    expect(settingsRes.body.settings).not.toHaveProperty('smtpPasswordEnc');
    expect(settingsRes.body.settings).not.toHaveProperty('whatsappAccessTokenEnc');
  });

  it('claims one manual Teleobi event only once and rechecks opt-outs at dispatch', async () => {
    const prisma = getPrisma();
    const student = await prisma.student.findFirstOrThrow({ where: { email: 'rahul.sharma@example.com' } });
    const contactKey = 'student:' + student.id;
    const existing = await prisma.recipientPreference.findUnique({ where: { contactKey } });
    if (!existing) {
      const pref = await prisma.recipientPreference.create({
        data: { contactKey, studentId: student.id, whatsappConsent: true },
      });
      testPreferences.push(pref.id);
    }
    const template = await prisma.messageTemplate.create({
      data: { name: 'Test notice', messageBody: '{{student_name}} {{amount}}', channel: 'whatsapp',
        whatsappTemplateName: 'notice', status: 'Approved' },
    });
    createdTemplateIds.push(template.id);
    const draft = async () => {
      const campaign = await createCampaign({
        campaignName: 'Test only', templateId: template.id, channel: 'whatsapp',
        filterCriteria: { amount: '250' }, selectionMode: 'manual', selectedContactKeys: [contactKey],
      });
      createdCampaignIds.push(campaign!.id);
      return campaign!.id;
    };
    setMessagingTransportOverride(null);
    const post = vi.fn(async (_url: string, _options: RequestInit) => new Response('ok'));
    vi.stubGlobal('fetch', post);
    vi.stubEnv('WHATSAPP_PROVIDER', 'webhook');
    vi.stubEnv('WHATSAPP_ENABLED', 'true');
    vi.stubEnv('WHATSAPP_WEBHOOK_URL', 'https://example.invalid/test');
    vi.stubEnv('WHATSAPP_TEMPLATE_MAP', JSON.stringify({
      'notice:en': { env: 'WHATSAPP_WEBHOOK_URL', fields: ['student_name', 'amount'] },
    }));
    try {
      const id = await draft();
      await processCampaignQueueJob(id);
      await processCampaignQueueJob(id);
      expect(post).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(post.mock.calls[0][1].body)).variables).toEqual(['Rahul Sharma', '250']);
      const recipient = await prisma.campaignRecipient.findFirstOrThrow({ where: { campaignId: id } });
      expect(recipient.deliveryStatus).toBe('sent');
      expect(recipient.deliveredAt).toBeNull();
      const second = await draft();
      await prisma.recipientPreference.update({ where: { contactKey }, data: { whatsappOptOut: true } });
      await processCampaignQueueJob(second);
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await prisma.recipientPreference.update({
        where: { contactKey }, data: { whatsappOptOut: existing?.whatsappOptOut ?? false },
      });
    }
  });
});

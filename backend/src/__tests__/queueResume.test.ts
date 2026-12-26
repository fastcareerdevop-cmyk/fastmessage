import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { closeDatabase, getPrisma, initDatabase } from '../config/db.js';
import { retryCampaignFailed } from '../services/campaignService.js';
import { setMessagingTransportOverride } from '../services/messagingService.js';
import { processCampaignQueueJob, UNCERTAIN } from '../services/queueService.js';

let templateId = '';
const made: string[] = [];
const sent: string[] = [];

beforeAll(async () => {
  await initDatabase();
  templateId = (await getPrisma().messageTemplate.create({ data: { name: 'Queue test', channel: 'whatsapp', messageBody: 'Hello', status: 'Approved' } })).id;
});
beforeEach(() => {
  sent.length = 0;
  setMessagingTransportOverride({ sendWhatsApp: async (p) => { sent.push(p.toMobile); return { success: true, providerMessageId: 'id' + p.toMobile }; } });
});
afterAll(async () => {
  setMessagingTransportOverride(null);
  vi.unstubAllEnvs();
  await getPrisma().campaign.deleteMany({ where: { id: { in: made } } });
  await getPrisma().recipientPreference.deleteMany({ where: { contactKey: { startsWith: 'mob:9190000100' } } });
  await getPrisma().messageTemplate.delete({ where: { id: templateId } });
  await closeDatabase();
});

async function campaign(statuses: string[], campaignStatus = 'Running') {
  const prisma = getPrisma();
  const mobiles = statuses.map((_, i) => '90000100' + String(i).padStart(2, '0'));
  await prisma.recipientPreference.createMany({ skipDuplicates: true, data: mobiles.map((m) => ({ contactKey: 'mob:91' + m, whatsappConsent: true })) });
  const c = await prisma.campaign.create({ data: { campaignName: 'Queue test', channel: 'whatsapp', templateId, audienceSource: [], filterCriteria: {}, campaignStatus } });
  made.push(c.id);
  await prisma.campaignRecipient.createMany({ data: mobiles.map((m, i) => ({
    campaignId: c.id, contactKey: 'mob:91' + m, studentName: 'S' + i, mobile: m, messageContent: 'Hello', deliveryStatus: statuses[i] })) });
  return c.id;
}
const rows = (campaignId: string) => getPrisma().campaignRecipient.findMany({ where: { campaignId }, orderBy: { mobile: 'asc' } });

it('goes on after a restart without sending anyone a second message', async () => {
  const id = await campaign(['sent', 'sending', 'pending', 'pending']);
  await processCampaignQueueJob(id);
  expect(sent.sort()).toEqual(['9000010002', '9000010003']);
  expect((await rows(id))[1]).toMatchObject({ deliveryStatus: 'failed', errorMessage: UNCERTAIN });
  expect((await retryCampaignFailed(id))?.retriedCount).toBe(0);
  expect((await getPrisma().campaign.findUniqueOrThrow({ where: { id } })).campaignStatus).toBe('Completed with Errors');
});

it('waits and tries again when Teleobi refuses because of too many calls', async () => {
  vi.stubEnv('WHATSAPP_PROVIDER', 'webhook');
  const id = await campaign(['pending']);
  let calls = 0;
  setMessagingTransportOverride({ sendWhatsApp: async () => (++calls === 1
    ? { success: false, errorMessage: 'Teleobi HTTP 429: Too many requests', isTemporaryError: false } : { success: true, providerMessageId: 'x' }) });
  await processCampaignQueueJob(id);
  expect(calls).toBe(2);
  expect((await rows(id))[0].deliveryStatus).toBe('sent');
}, 40000);

it('stops at once when paused, and stays paused', async () => {
  const id = await campaign(Array(40).fill('pending'));
  const run = processCampaignQueueJob(id);
  await vi.waitFor(() => expect(sent.length).toBeGreaterThan(3), 5000);
  await getPrisma().campaign.update({ where: { id }, data: { campaignStatus: 'Paused' } });
  await run;
  const all = await rows(id);
  expect(all.filter((r) => r.deliveryStatus === 'sent')).toHaveLength(sent.length);
  expect(all.filter((r) => r.deliveryStatus === 'pending')).toHaveLength(40 - sent.length);
  expect(new Set(sent).size).toBe(sent.length);
  expect((await getPrisma().campaign.findUniqueOrThrow({ where: { id } })).campaignStatus).toBe('Paused');
}, 20000);

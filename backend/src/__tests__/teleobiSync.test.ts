import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { closeDatabase, getPrisma, initDatabase } from '../config/db.js';
import { ensureImportTables } from '../services/importService.js';
import { messageReport } from '../services/messageReport.js';
import { forgetSync, pace, startSync, stopSync, syncFinished, syncState } from '../services/teleobiSync.js';

// 230 students in Teleobi, 50 chats a page. Replies are far from the first 100.
const N = 230;
const mobile = (i: number) => '9100000' + String(i).padStart(3, '0');
const sentAt = new Date(Date.now() - 20 * 3600000);
const iso = (min: number) => new Date(sentAt.getTime() + min * 60000).toISOString();
const wrote: Record<number, any[]> = {};
let calls: string[] = [];
let limited = 0;
let campaignId = '';

const ours = (i: number) => ({ id: 'o' + i, wa_message_id: 'w' + i, direction: 'outbound', messageType: 'template', delivery_status: i % 2 ? 'delivered' : 'sent', createdAt: iso(0) });
const typed = (i: number, text: string, min: number) => ({ id: 'in' + i + '_' + min, wa_message_id: 'win' + i + '_' + min, direction: 'inbound', messageType: 'text', content: text, createdAt: iso(min) });
const chat = (i: number) => {
  const last = [ours(i), ...(wrote[i] ?? [])].at(-1);
  return { contact: { id: 'c' + i, phone_number: '91' + mobile(i) }, unread_count: 0, lastMessage: { id: last.id, direction: last.direction, createdAt: last.createdAt } };
};

beforeAll(async () => {
  Object.assign(pace, { gap: 0, whileSending: 0, limitWait: 5, beat: 0 });
  await initDatabase();
  await ensureImportTables();
});
beforeEach(async () => {
  forgetSync();
  calls = []; limited = 0;
  for (const k of Object.keys(wrote)) delete wrote[Number(k)];
  vi.stubEnv('WHATSAPP_API_KEY', 'k');
  vi.stubGlobal('fetch', vi.fn(async (url: any, options: any) => {
    expect(options.method ?? 'GET').toBe('GET');
    const u = new URL(String(url)); calls.push(u.pathname.split('/v1/')[1] + u.search);
    if (u.pathname.endsWith('/phone-numbers')) return Response.json({ success: true, data: [{ id: 'n1', waba_id: '6b055e962a2060e0430d3ff6', status: 'CONNECTED' }] });
    if (limited > 0 && calls.length % 7 === 0) { limited--; return new Response('', { status: 429 }); }
    if (u.pathname.endsWith('/chat')) {
      const from = (Number(u.searchParams.get('page')) - 1) * 50;
      return Response.json({ data: Array.from({ length: N }, (_, i) => chat(i)).sort((a, b) => b.lastMessage.createdAt.localeCompare(a.lastMessage.createdAt)).slice(from, from + 50) });
    }
    const i = Number(u.searchParams.get('contact_id')!.slice(1));
    return Response.json({ success: true, messages: [{ messageGroups: [{ messages: [ours(i), ...(wrote[i] ?? [])] }] }] });
  }));
  const prisma = getPrisma();
  if (campaignId) await prisma.campaign.deleteMany({ where: { id: campaignId } });
  campaignId = (await prisma.campaign.create({ data: { campaignName: 'Sync test', channel: 'whatsapp', audienceSource: [], filterCriteria: {}, campaignStatus: 'Completed' } })).id;
  await prisma.campaignRecipient.createMany({ data: Array.from({ length: N }, (_, i) => ({ campaignId, contactKey: 'mob:91' + mobile(i), studentName: 'S' + i,
    mobile: mobile(i), messageContent: 'Hi', deliveryStatus: 'sent', providerMessageId: 'w' + i, sentAt })) });
});
afterAll(async () => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  await getPrisma().campaign.deleteMany({ where: { id: campaignId } });
  await closeDatabase();
});
// Only this test's campaign: other test files use the same database at the same time.
const sync = async (recent = true) => { await startSync({ campaignId, recent }); await syncFinished(); return syncState(); };
const summary = async () => (await messageReport({ campaignId, status: '', search: '', table: '', from: '', to: '', page: 1, limit: 10 })).summary;

it('finds the reply of every student, also when Teleobi limits the calls', async () => {
  for (const i of [0, 57, 120, 171, 229]) wrote[i] = [typed(i, 'Fees?', 30)];
  wrote[171].push({ id: 'bot', direction: 'outbound', messageType: 'text', createdAt: iso(31) }); // answered by a bot since
  limited = 12;
  const state = await sync();
  expect(state).toMatchObject({ running: false, problem: '', replies: 5, checked: 225 });
  expect(limited).toBe(0);
  // Whoever replies has received the message, besides the 115 reported as delivered.
  expect(await summary()).toMatchObject({ sent: N, replied: 5, delivered: 117 });
});

it('reads replies before anything else, and next time only what is new', async () => {
  wrote[200] = [typed(200, 'Stop', 5)];
  await sync();
  expect(calls.findIndex((c) => c.includes('contact_id=c200&'))).toBeLessThan(5);
  calls = [];
  wrote[3] = [typed(3, 'Yes', 60)];
  expect((await sync()).replies).toBe(1);
  expect(calls.length).toBeLessThan(6);
  expect((await sync()).replies).toBe(0);
  expect((await summary()).replied).toBe(2);
});

it('shares one run between open pages, and can be stopped', async () => {
  await Promise.all([startSync({ campaignId: '', recent: true }), startSync({ campaignId: '', recent: true })]);
  await syncFinished();
  expect(calls.filter((c) => c.includes('contact_id=c9&')).length).toBe(1);
  forgetSync(); calls = [];
  await startSync({ campaignId: '', recent: false });
  await new Promise((r) => setTimeout(r, 150));
  await stopSync();
  await syncFinished();
  expect(await syncState()).toMatchObject({ running: false, problem: '' });
  expect(calls.length).toBeLessThan(N);
});

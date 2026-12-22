import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ kv: new Map<string, any>(), logs: [] as any[], optOut: false }));
vi.mock('../config/db.js', () => ({ getPrisma: () => ({
  $executeRawUnsafe: async (sql: string, key: string, value?: string) => {
    if (sql.startsWith('INSERT')) {
      if (sql.includes('DO NOTHING') && db.kv.has(key)) return 0;
      db.kv.set(key, value ? JSON.parse(value) : {});
    } else if (sql.startsWith('DELETE')) db.kv.delete(key);
    return 1;
  },
  $queryRawUnsafe: async (_sql: string, like: string) => [...db.kv].filter(([k]) => k.startsWith(like.replace('%', ''))).map(([, value]) => ({ value })),
  campaign: { findMany: async () => [{ id: 'camp', filterCriteria: { teleobiFlowId: 'flow1' } }, { id: 'plain', filterCriteria: {} }] },
  campaignRecipient: { findFirst: async ({ where }: any) => where.providerMessageId.in.includes('out1') && where.campaignId.in.includes('camp')
    ? { id: 'r1', campaignId: 'camp', contactKey: 'k', studentId: null, studentName: 'Asha', mobile: '9876543210' } : null },
  campaignLog: { create: async ({ data }: any) => { db.logs.push(data); return data; }, findFirst: async () => null, count: async () => 0 },
  recipientPreference: { findMany: async () => [{ whatsappOptOut: db.optOut }] },
}) }));
vi.mock('../services/settingsService.js', () => ({ getDecryptedSettings: async () => ({ whatsappProvider: 'webhook' }) }));

const { copyFlow, extractFlow, flatMessages, pollTaps, readTaps } = await import('../services/tapFlows.js');

const at = (seconds: number) => new Date(Date.parse('2026-12-22T12:00:00Z') + seconds * 1000).toISOString();
const inbound = (id: string, s: number, extra: any = {}) => ({ id, direction: 'inbound', messageType: 'text', content: 'tracking',
  wa_message_id: 'w-' + id, createdAt: at(s), sender: { name: 'Divya Yadav' }, ...extra });
const flowMsg = (id: string, s: number, extra: any = {}) => ({ id, direction: 'outbound', messageType: 'text', content: 'Heads up Divya Yadav',
  wa_message_id: 'w-' + id, createdAt: at(s), sent_via: { kind: 'bot_flow', ref_id: 'flow1', ref_name: 'tracking_data' }, ...extra });
const buttons = { messageType: 'interactive', content: 'Any issue?', interactiveData: { interactiveType: 'button', buttons: [{ title: 'Connect Team FAST', id: 'f422c02___src-btn-0' }] } };
const template = { id: 'out1', direction: 'outbound', messageType: 'template', wa_message_id: 'w-out1', createdAt: at(100), sent_via: { kind: 'api' } };
const tap = (id: string, s: number) => inbound(id, s, { messageType: 'button', content: 'View Details', reply_message_id: 'w-out1',
  interactiveData: { type: 'button_reply', button_reply: { id: 'tracking', title: 'View Details' } } });
const typed = [inbound('t', 0), flowMsg('f1', 1), flowMsg('f2', 2, buttons)];

let chat: any[]; let sends: any[];
beforeEach(() => {
  db.kv.clear(); db.logs.length = 0; db.optOut = false; chat = []; sends = [];
  vi.stubEnv('WHATSAPP_ENABLED', 'true'); vi.stubEnv('WHATSAPP_API_KEY', 'k');
  vi.useFakeTimers({ now: Date.parse(at(50)) });
  vi.stubGlobal('fetch', vi.fn(async (url: any, options: any) => {
    const u = String(url);
    if (u.endsWith('/messages/send')) { sends.push(JSON.parse(options.body)); return Response.json({ success: true, data: { id: 's' + sends.length } }); }
    if (u.includes('/phone-numbers')) return Response.json({ success: true, data: [{ id: 'n1', waba_id: '6b055e962a2060e0430d3ff6', status: 'CONNECTED' }] });
    if (u.includes('/chat?')) { const last = chat[chat.length - 1];
      return Response.json({ data: [{ contact: { id: 'c1', phone_number: '919876543210' }, lastMessage: last && { id: last.id, direction: last.direction, createdAt: last.createdAt } }] }); }
    return Response.json({ success: true, messages: [{ dateKey: 'd', messageGroups: [{ messages: chat }] }], pagination: { hasMore: false } });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const poll = async () => { const p = pollTaps(); await vi.advanceTimersByTimeAsync(5000); await p; };

it('copies the start of a flow, keeps its button IDs and removes the tester\'s name', () => {
  const later = [inbound('b', 10, { messageType: 'interactive', interactiveData: { button_reply: { id: 'f422c02___src-btn-0' } } }), flowMsg('f3', 11)];
  expect(extractFlow(flatMessages([...typed, ...later].reverse()), 'flow1')).toEqual({ name: 'tracking_data', unsupported: [], messages: [
    { type: 'text', text: 'Heads up {{student_name}}' },
    { type: 'buttons', text: 'Any issue?', buttons: [{ id: 'f422c02___src-btn-0', title: 'Connect Team FAST' }] }] });
  expect(extractFlow(typed, 'other')).toBeNull();
  expect(extractFlow([inbound('t', 0), flowMsg('f1', 1, { messageType: 'list' })], 'flow1')!.unsupported).toEqual(['list']);
});

it('sends the copied flow once for a tap, and not again', async () => {
  chat = typed;
  expect(await copyFlow('flow1', '9876543210')).toMatchObject({ copy: { name: 'tracking_data' } });
  chat = [...typed, template, tap('a', 105)];
  vi.setSystemTime(Date.parse(at(108)));
  await poll();
  expect(sends).toHaveLength(0); // Teleobi still has time to answer
  vi.setSystemTime(Date.parse(at(120)));
  await poll();
  expect(sends).toMatchObject([{ type: 'text', text: 'Heads up Asha', to: '919876543210', from: 'n1' },
    { type: 'buttons', buttons: [{ id: 'f422c02___src-btn-0', title: 'Connect Team FAST' }] }]);
  expect(db.logs.map(l => l.eventType)).toEqual(['button_click', 'auto_reply']);
  expect(db.logs[1].response).toMatchObject({ success: true, sent: 2, total: 2 });
  chat = [...chat, inbound('later', 130)];
  vi.setSystemTime(Date.parse(at(150)));
  await poll();
  expect(sends).toHaveLength(2);
});

it('stays silent when Teleobi answered, the student opted out, or the tap is older than the copy', async () => {
  expect(readTaps([template, tap('a', 105), flowMsg('own', 107)])[0].answered).toBe(true);
  chat = typed;
  await copyFlow('flow1', '9876543210');
  db.optOut = true;
  chat = [template, tap('b', 105)];
  vi.setSystemTime(Date.parse(at(120)));
  await poll();
  expect(sends).toHaveLength(0);
  expect(db.logs[1].response).toMatchObject({ success: false, error: 'Student opted out' });
  db.optOut = false; db.logs.length = 0;
  chat = [template, tap('old', -3600)];
  await poll();
  expect(sends).toHaveLength(0);
  expect(db.logs).toHaveLength(0);
});

it('answers a tap made shortly before the flow was copied', async () => {
  vi.setSystemTime(Date.parse(at(400)));
  chat = [...typed, template, tap('early', 105)];
  await copyFlow('flow1', '9876543210');
  await poll();
  expect(sends).toHaveLength(2);
});

import { afterEach, expect, it, vi } from 'vitest';

const kv = vi.hoisted(() => new Map<string, any>());
vi.mock('../config/db.js', () => ({ getPrisma: () => ({
  $executeRawUnsafe: async (_sql: string, key?: string, value?: string) => { if (key) kv.set(key, JSON.parse(value!)); return 1; },
  $queryRawUnsafe: async (_sql: string, key: string) => kv.has(key) ? [{ value: kv.get(key) }] : [],
}) }));
const { findFlowStarts, getLearned, learn, payloadFor, tapsIn } = await import('../services/flowStarts.js');

const at = (s: number) => new Date(Date.parse('2026-12-22T12:00:00Z') + s * 1000).toISOString();
const sent = (id: string, s: number) => ({ id, direction: 'outbound', wa_message_id: 'w' + id, createdAt: at(s), template: { template_name: 'promo' }, sent_via: { kind: 'campaign' } });
const tap = (to: string, s: number, payload: string) => ({ id: 'tap' + s, direction: 'inbound', messageType: 'button', reply_message_id: 'w' + to, createdAt: at(s),
  sender: { name: 'Asha Private', id: '919876543210' }, metadata: { button: { payload, text: 'View Details' } } });
const flow = (s: number, id: string) => ({ id: 'f' + s, direction: 'outbound', createdAt: at(s), sent_via: { kind: 'bot_flow', ref_id: id, ref_name: 'name-' + id } });
const seen = (payload: string, flowId: string) => ({ payload, flowId, button: 'View Details', template: '', sentVia: '', flowName: '' });

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('links a tap to the flow Teleobi ran for it, not to a later one', () => {
  const taps = tapsIn([sent('a', 0), tap('a', 5, 'tracking_data'), { id: 'typed', direction: 'inbound', messageType: 'text', createdAt: at(20) }, flow(21, 'F1'),
    sent('b', 30), tap('b', 35, 'go:F1'), flow(36, 'F1')]);
  expect(taps.map(t => [t.payload, t.flowId, t.sentVia])).toEqual([['tracking_data', '', 'campaign'], ['go:F1', 'F1', 'campaign']]);
});

it('learns only unambiguous payloads, and a rule only from two flows', () => {
  const one = learn([seen('go:F1', 'F1'), seen('View Details', 'F2'), seen('same', 'F3'), seen('same', 'F4')]);
  expect(one).toEqual({ exact: { F1: 'go:F1' }, pattern: '' });
  expect(payloadFor(one, 'F9')).toBeUndefined();
  const two = learn([seen('go:F1', 'F1'), seen('go:F2', 'F2')]);
  expect(payloadFor(two, 'F9')).toBe('go:F9');
});

it('searches chats, stores what it learned and returns no student details', async () => {
  vi.stubEnv('WHATSAPP_API_KEY', 'k');
  vi.stubGlobal('fetch', vi.fn(async (url: any, options: any) => {
    expect(options.method ?? 'GET').toBe('GET');
    const u = String(url);
    if (u.includes('/phone-numbers')) return Response.json({ success: true, data: [{ id: 'n1', waba_id: '6b055e962a2060e0430d3ff6', status: 'CONNECTED' }] });
    if (u.includes('/chat?')) return Response.json({ data: u.includes('page=1&') ? [{ contact: { id: 'c1', name: 'Asha Private' } }] : [] });
    return Response.json({ success: true, messages: [{ messageGroups: [{ messages: [sent('b', 30), tap('b', 35, 'go:F1'), flow(36, 'F1')] }] }] });
  }));
  const result = await findFlowStarts();
  expect(result).toMatchObject({ chatsRead: 1, taps: 1, tapsThatStartedAFlow: 1, learned: { exact: { F1: 'go:F1' } } });
  expect(JSON.stringify(result)).not.toMatch(/Asha|9876543210/);
  expect((await getLearned()).exact.F1).toBe('go:F1');
});

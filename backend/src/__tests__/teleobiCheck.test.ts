import { afterEach, expect, it, vi } from 'vitest';
import { checkTeleobiButtons, linkFields } from '../services/teleobiCheck.js';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('reports button links and only the asked number\'s messages, without secrets', async () => {
  vi.stubEnv('WHATSAPP_API_KEY', 'k');
  const template = { _id: 't1', name: 'promo', components: [{ type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'View', flow_id: 'f9' }] }] };
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, options: any) => {
    const u = String(url); calls.push(u);
    expect(options.method ?? 'GET').toBe('GET');
    if (u.includes('/templates/t1')) return Response.json({ data: template });
    if (u.includes('/templates?')) return Response.json({ data: u.includes('page=1&') ? [template] : [] });
    if (u.includes('/contacts?')) return Response.json({ data: { contacts: [{ _id: 'other', phone_number: '919999999999' }, { _id: 'c1', phone_number: '919876543210' }] } });
    return Response.json({ data: { messages: [{ content: 'View', button: { payload: 'tracking' }, access_token: 'x' }] } });
  }));
  const result: any = await checkTeleobiButtons('9876543210');
  expect(result.templates).toHaveLength(1);
  expect(JSON.stringify(result.templates[0].links)).toContain('f9');
  expect(result.chat.messages).toEqual([{ content: 'View', button: { payload: 'tracking' }, access_token: '[hidden]' }]);
  expect(calls.some(u => u.includes('contact_id=c1'))).toBe(true);
  expect(calls.some(u => u.includes('contact_id=other'))).toBe(false);
  expect(linkFields({ a: { api_key_flow: 'no' } })).toEqual({});
  expect(await checkTeleobiButtons('12')).toEqual({ error: 'Enter a valid Indian mobile number' });
});

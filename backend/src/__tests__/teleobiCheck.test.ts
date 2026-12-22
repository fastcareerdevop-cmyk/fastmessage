import { afterEach, expect, it, vi } from 'vitest';
import { checkTeleobiButtons, messageRows, shape } from '../services/teleobiCheck.js';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('returns only the asked number\'s messages, newest first, without secrets', async () => {
  vi.stubEnv('WHATSAPP_API_KEY', 'k');
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, options: any) => {
    const u = String(url); calls.push(u);
    expect(options.method ?? 'GET').toBe('GET');
    if (u.includes('/contacts?')) return Response.json({ data: { contacts: [{ _id: 'other', phone_number: '919999999999' }, { _id: 'c1', phone_number: '919876543210' }] } });
    if (u.includes('/chat?')) return Response.json({ data: { chats: [] } });
    if (u.includes('/phone-numbers')) return Response.json({ data: [{ _id: 'n1', waba_id: '6b055e962a2060e0430d3ff6' }] });
    // Empty until the sender is named, and grouped by day.
    return Response.json({ data: u.includes('whatsapp_phone_number_id=n1') ? { messages: [{ date: '2026-12-22', messages: [
      { _id: 'm1', message_type: 'template', created_at: '2026-12-22T11:45:00Z' },
      { _id: 'm2', message_type: 'button', button: { payload: 'tracking' }, access_token: 'x', created_at: '2026-12-22T11:46:00Z' }] }] } : { messages: [] } });
  }));
  const result: any = await checkTeleobiButtons('9876543210');
  expect(result.messages.map((m: any) => m._id)).toEqual(['m2', 'm1']);
  expect(result.messages[0]).toMatchObject({ button: { payload: 'tracking' }, access_token: '[hidden]' });
  expect(calls.some(u => u.includes('contact_id=other'))).toBe(false);
  expect(JSON.stringify(result)).not.toContain('919999999999');
  expect(await checkTeleobiButtons('12')).toEqual({ error: 'Enter a valid Indian mobile number' });
});

it('describes a reply without its values', () => {
  expect(shape({ name: 'Asha', '9876543210': 1, token: 't', list: [{ a: 1 }] }))
    .toEqual({ name: 'string', '<key>': 'number', token: '[hidden]', list: { items: 1, first: { a: 'number' } } });
  expect(messageRows({ '2026-12-22': [{ wa_message_id: 'w' }] })).toHaveLength(1);
});

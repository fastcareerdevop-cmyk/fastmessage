import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sendTeleobi } from '../services/teleobi.js';

const payload = {
  toMobile: '09876543210', textBody: 'private preview', templateName: 'notice',
  notification: {
    eventId: 'event1', approved: true, consent: true,
    templateBody: '{{student_name}} {{amount}} {{date}} {{custom_message}} {{course}}',
    fields: { student_name: 'A', course: 'CA', amount: '100', date: '15/12/2026', custom_message: 'Welcome' },
  },
};
const post = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', post.mockReset());
  vi.stubEnv('WHATSAPP_ENABLED', 'true');
  vi.stubEnv('WHATSAPP_WEBHOOK_URL', 'https://example.invalid/dispatch');
  vi.stubEnv('WHATSAPP_WEBHOOK_URL_NOTICE', 'https://example.invalid/notice');
  vi.stubEnv('WHATSAPP_TEMPLATE_MAP', JSON.stringify({
    'notice:en': { env: 'WHATSAPP_WEBHOOK_URL_NOTICE', fields: ['student_name','course','date','amount','custom_message'] },
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it.each(['9876543210', '+91 98765-43210', '09876543210'])('maps %s to approved route only', async toMobile => {
  post.mockResolvedValue(new Response('ok'));
  expect((await sendTeleobi({ ...payload, toMobile })).success).toBe(true);
  const [url, options] = post.mock.calls[0];
  expect(url).toBe('https://example.invalid/notice');
  expect(options.method).toBe('POST');
  expect(JSON.parse(options.body)).toMatchObject({
    phone: '919876543210', mobile: '919876543210', phoneNumber: '+919876543210',
    variables: ['A', 'CA', '15/12/2026', '100', 'Welcome'],
  });
  expect(options.body).not.toContain('private preview');
});
it('blocks disabled, unmapped, invalid, incomplete or unconsented sends', async () => {
  for (const change of [{ templateName: 'dispatch' }, { languageCode: 'hi' }, { toMobile: '123' },
    ...[{ consent: false }, { approved: false }, { fields: {} }, { templateBody: '{{other}}' }]
      .map(c => ({ notification: { ...payload.notification, ...c } }))]) {
    expect((await sendTeleobi({ ...payload, ...change })).success).toBe(false);
  }
  vi.stubEnv('WHATSAPP_ENABLED', 'false');
  expect((await sendTeleobi(payload)).success).toBe(false);
  expect(post).not.toHaveBeenCalled();
});
it('sanitizes rejected and uncertain outcomes without automatic retries', async () => {
  post.mockResolvedValueOnce(new Response('parameter of type text is missing text value'))
    .mockResolvedValueOnce(new Response('secret', { status: 500 }))
    .mockResolvedValueOnce(new Response('{"success":false}'))
    .mockRejectedValueOnce(new Error('secret'));
  for (let i = 0; i < 4; i++) {
    const result = await sendTeleobi(payload);
    expect(result).toMatchObject({ success: false, isTemporaryError: false });
    expect(JSON.stringify(result)).not.toContain('secret');
  }
});

it('limits direct text to current manual replies and uses only the fixed API host', async () => {
  vi.stubEnv('WHATSAPP_TEMPLATE_MAP', JSON.stringify({
    'notice:en': { mode: 'text', fields: ['student_name','course','date','amount','custom_message'] },
  }));
  const reply = { ...payload, notification: { ...payload.notification, manualReplyAt: new Date().toISOString() } };
  vi.stubEnv('WHATSAPP_API_KEY', '');
  expect((await sendTeleobi(reply)).success).toBe(false);
  vi.stubEnv('WHATSAPP_API_KEY', 'mock-only');
  expect((await sendTeleobi(payload)).success).toBe(false);
  const expired = { ...reply.notification, manualReplyAt: new Date(Date.now() - 86400000).toISOString() };
  expect((await sendTeleobi({ ...reply, notification: expired })).success).toBe(false);
  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValueOnce(Response.json({ success: true, data: {
    wa_message_id: 'wamid.mock', recipient_number: '919876543210', delivery_status: 'sent',
  }}));
  const result = await sendTeleobi(reply);
  expect(result).toMatchObject({ success: true, providerMessageId: 'wamid.mock', delivered: false });
  const [url, options] = post.mock.calls[0];
  expect(url).toBe('https://api.teleobi.com/api/v1/messages/send');
  expect(options.headers['x-api-key']).toBe('mock-only');
  expect(JSON.parse(options.body)).toEqual({ to: '919876543210', type: 'text', text: payload.textBody });
  post.mockResolvedValueOnce(new Response('ok'));
  expect((await sendTeleobi(reply)).success).toBe(false);
});

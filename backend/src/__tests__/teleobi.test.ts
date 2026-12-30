import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sendTeleobi, teleobiCatalog } from '../services/teleobi.js';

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
  // The connected sender is looked up before each message.
  const sender = () => Response.json({ success: true, data: [
    { id: 'p1', waba_id: '6b055e962a2060e0430d3ff6', status: 'CONNECTED' },
  ] });
  post.mockResolvedValueOnce(sender()).mockResolvedValueOnce(Response.json({ success: true, data: {
    wa_message_id: 'wamid.mock', recipient_number: '919876543210', delivery_status: 'sent',
  }}));
  const result = await sendTeleobi(reply);
  expect(result).toMatchObject({ success: true, providerMessageId: 'wamid.mock', delivered: false });
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0][0]).toBe('https://api.teleobi.com/api/v1/phone-numbers');
  const [url, options] = post.mock.calls[1];
  expect(url).toBe('https://api.teleobi.com/api/v1/messages/send');
  expect(options.headers['x-api-key']).toBe('mock-only');
  expect(JSON.parse(options.body)).toEqual({ from: 'p1', to: '919876543210', type: 'text', text: payload.textBody });
  post.mockResolvedValueOnce(sender()).mockResolvedValueOnce(new Response('ok'));
  expect((await sendTeleobi(reply)).success).toBe(false);
  expect(post).toHaveBeenCalledTimes(4);
});

it('sends synced {{1}}…{{n}} templates with campaign values in number order', async () => {
  vi.stubEnv('WHATSAPP_TEMPLATE_MAP', '{}');
  vi.stubEnv('WHATSAPP_API_KEY', 'k');
  const waba = '6b055e962a2060e0430d3ff6';
  const body = 'Hi,\n\n{{1}}\nUpdates here.\n\n📌 {{2}}\n\n{{3}} FAST Education';
  post.mockImplementation(async (url: any) => {
    const u = String(url);
    if (u.includes('/templates')) return new Response(JSON.stringify({ data: [
      { _id: 't1', name: 'signup_note', language: 'en', status: 'APPROVED', waba_id: waba, body },
    ] }));
    if (u.includes('/phone-numbers')) return new Response(JSON.stringify({ success: true, data: [
      { id: 'p1', waba_id: waba, status: 'CONNECTED' },
    ] }));
    return new Response(JSON.stringify({ success: true, data: {
      id: 'm1', message_type: 'template', delivery_status: 'queued', recipient_number: '919876543210' } }));
  });
  const notification = { ...payload.notification, templateBody: body,
    fields: { '1': 'Thanks A', '2': 'Invoice by email', '3': 'To view your booking id' } };
  const result = await sendTeleobi({ ...payload, templateName: 'signup_note', notification });
  expect(result.success).toBe(true);
  const sent = post.mock.calls.find(([u]) => String(u).endsWith('/messages/send'))!;
  expect(JSON.parse(sent[1].body)).toMatchObject({
    from: 'p1', template: 'signup_note', variables: ['Thanks A', 'Invoice by email', 'To view your booking id'],
  });
  post.mockClear();
  const missing = await sendTeleobi({ ...payload, templateName: 'signup_note',
    notification: { ...notification, fields: { '1': 'x', '2': 'y' } } });
  expect(missing.success).toBe(false);
  expect(post.mock.calls.some(([u]) => String(u).endsWith('/messages/send'))).toBe(false);
});

it('reads Teleobi variable samples from Meta examples or flat lists', async () => {
  const { teleobiTemplateSamples } = await import('../services/teleobi.js');
  vi.stubEnv('WHATSAPP_API_KEY', 'k');
  const waba = '6b055e962a2060e0430d3ff6';
  post.mockResolvedValueOnce(new Response(JSON.stringify({ data: [{
    _id: 't1', name: 'fast_care', language: 'en', status: 'APPROVED', waba_id: waba,
    components: [{ type: 'BODY', text: '{{1}} {{2}}', example: { body_text: [['Enrolled', 'Fee Collected']] } }],
  }] })));
  expect(await teleobiTemplateSamples('fast_care', 'en')).toEqual({ samples: { '1': 'Enrolled', '2': 'Fee Collected' } });
  post.mockResolvedValueOnce(new Response(JSON.stringify({ data: [{
    _id: 't2', name: 'placed', language: 'en', status: 'APPROVED', waba_id: waba, body: '{{1}}',
    variable_samples: [{ key: '{{1}}', value: "You've been placed, Mumbai Campus" }],
  }] })));
  expect(await teleobiTemplateSamples('placed', 'en')).toEqual({ samples: { '1': "You've been placed, Mumbai Campus" } });
});

it('shows only Teleobi structured reasons on HTTP errors', async () => {
  post.mockResolvedValueOnce(new Response(JSON.stringify({ success: false, message: 'Template header requires an image' }), { status: 500 }));
  expect((await sendTeleobi(payload)).errorMessage).toBe('Teleobi HTTP 500: Template header requires an image');
});

it('reads a media header and sends its link with the template', async () => {
  const { teleobiTemplateSamples } = await import('../services/teleobi.js');
  vi.stubEnv('WHATSAPP_TEMPLATE_MAP', '{}');
  vi.stubEnv('WHATSAPP_API_KEY', 'k');
  const waba = '6b055e962a2060e0430d3ff6';
  const body = 'Hi {{1}}';
  const row = { _id: 'h1', name: 'promo_img', language: 'en', status: 'APPROVED', waba_id: waba, components: [
    { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['https://cdn.example/banner.jpg'] } },
    { type: 'BODY', text: body, example: { body_text: [['Riya']] } },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Site' }, { type: 'QUICK_REPLY', text: 'View details' }, { type: 'QUICK_REPLY', text: 'Stop' }] },
  ] };
  post.mockImplementation(async (url: any) => {
    const u = String(url);
    if (u.includes('/templates')) return new Response(JSON.stringify({ data: [row] }));
    if (u.includes('/phone-numbers')) return new Response(JSON.stringify({ success: true, data: [{ id: 'p1', waba_id: waba, status: 'CONNECTED' }] }));
    return new Response(JSON.stringify({ success: true, data: {
      id: 'm1', message_type: 'template', delivery_status: 'queued', recipient_number: '919876543210' } }));
  });
  expect(await teleobiTemplateSamples('promo_img', 'en')).toEqual({ samples: {
    '1': 'Riya', header_format: 'IMAGE', header: 'https://cdn.example/banner.jpg' } });
  const notification = { ...payload.notification, templateBody: body,
    fields: { '1': 'Riya', header_url: 'https://cdn.example/b.png', header_format: 'IMAGE' } };
  expect((await sendTeleobi({ ...payload, templateName: 'promo_img', notification }))).toMatchObject({
    success: true, rawResponse: { buttonKeyword: 'none (default Button flow)' } });
  const sent = JSON.parse(post.mock.calls.find(([u]) => String(u).endsWith('/messages/send'))![1].body);
  expect(sent).toMatchObject({ variables: ['Riya'], header_media: 'https://cdn.example/b.png' });
  expect(sent.components).toBeUndefined();
  // A chosen flow travels as the button payload, with header and body repeated in Meta's format.
  const withFlow = (extra: any) => sendTeleobi({ ...payload, templateName: 'promo_img',
    notification: { ...notification, fields: { ...notification.fields, ...extra } } });
  post.mockClear();
  expect(await withFlow({ teleobi_flow_id: 'f1', teleobi_flow_keyword: 'fast feedback' })).toMatchObject({
    success: true, rawResponse: { buttonKeyword: 'fast feedback' } });
  const flowSend = JSON.parse(post.mock.calls.find(([u]) => String(u).endsWith('/messages/send'))![1].body);
  expect(flowSend.flow_id).toBeUndefined();
  expect(flowSend.components).toEqual([
    { type: 'header', parameters: [{ type: 'image', image: { link: 'https://cdn.example/b.png' } }] },
    { type: 'body', parameters: [{ type: 'text', text: 'Riya' }] },
    { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'fast feedback' }] },
  ]);
  // Header type missing from Teleobi's data: the supplied link must still be sent.
  const head = row.components.shift()!;
  for (const [saved, type] of [['IMAGE', 'image'], ['VIDEO', 'video'], [undefined, 'image']] as const) {
    post.mockClear();
    await withFlow({ teleobi_flow_id: 'f1', teleobi_flow_keyword: 'fast feedback', header_format: saved });
    const again = JSON.parse(post.mock.calls.find(([u]) => String(u).endsWith('/messages/send'))![1].body);
    expect(again.components[0]).toEqual({ type: 'header', parameters: [{ type, [type]: { link: 'https://cdn.example/b.png' } }] });
  }
  // Template without a header: WhatsApp refuses the image once, then it is sent without it and remembered.
  const answer = post.getMockImplementation()!;
  post.mockImplementation(async (url: any, options: any) =>
    String(url).endsWith('/messages/send') && String(options.body).includes('"type":"header"')
      ? new Response(JSON.stringify({ success: false, message: 'WhatsApp API error: header: Template does not contain title component, no parameters allowed' }), { status: 500 })
      : answer(url, options));
  const bodies = () => post.mock.calls.filter(([u]) => String(u).endsWith('/messages/send')).map(c => JSON.parse(c[1].body));
  for (const attempts of [2, 1]) {
    post.mockClear();
    expect((await withFlow({ teleobi_flow_id: 'f1', teleobi_flow_keyword: 'fast feedback' })).success).toBe(true);
    expect(bodies()).toHaveLength(attempts);
    expect(bodies().at(-1).components.map((c: any) => c.type)).toEqual(['body', 'button']);
    expect(bodies().at(-1).header_media === undefined || attempts === 1).toBe(true);
  }
  // Delivered with components but labelled differently by Teleobi: still sent. A different recipient is not.
  const reply = (extra: any) => post.mockImplementation(async (url: any, options: any) =>
    String(url).endsWith('/messages/send') ? new Response(JSON.stringify({ success: true, message: 'Message sent successfully', data: {
      id: 'm2', wa_jid: null, delivery_status: 'sent', message_type: 'interactive', recipient_number: '+91 98765 43210', ...extra } }))
      : answer(url, options));
  const flowFields = { teleobi_flow_id: 'f1', teleobi_flow_keyword: 'tracking' };
  reply({});
  expect(await withFlow(flowFields)).toMatchObject({ success: true, providerMessageId: 'm2', rawResponse: { buttonKeyword: 'tracking' } });
  reply({ recipient_number: 'IN.1770068300870824', message_type: 'template' });
  expect(await withFlow(flowFields)).toMatchObject({ success: true, providerMessageId: 'm2' });
  reply({ recipient_number: '919999999999' });
  expect(await withFlow(flowFields)).toMatchObject({ success: false, rawResponse: { buttonKeyword: 'tracking' } });
  post.mockImplementation(answer);
  row.components.unshift(head);
  expect((await withFlow({ teleobi_flow_id: 'gone' })).errorMessage).toMatch(/not in the saved list/);
  const bad = await sendTeleobi({ ...payload, templateName: 'promo_img',
    notification: { ...notification, fields: { ...notification.fields, header_url: 'http://x/y.png' } } });
  expect(bad.errorMessage).toMatch(/https/);
});

it('repeats the template list read when Teleobi is briefly down, and does not blame the API key', async () => {
  vi.stubEnv('WHATSAPP_API_KEY', 'k');
  vi.useFakeTimers();
  try {
    const run = async () => { const result = teleobiCatalog(1); await vi.runAllTimersAsync(); return result; };
    post.mockReset();
    post.mockResolvedValueOnce(new Response('', { status: 502 })).mockResolvedValueOnce(Response.json({ success: true, data: [] }));
    expect(JSON.stringify(await run())).not.toContain('502');
    expect(post).toHaveBeenCalledTimes(2);
    post.mockReset();
    post.mockImplementation(async () => new Response('', { status: 502 }));
    expect(await run()).toMatchObject({ error: expect.stringContaining('temporarily down (HTTP 502)') });
    expect(post).toHaveBeenCalledTimes(3);
    post.mockReset();
    post.mockImplementation(async () => new Response('', { status: 401 }));
    expect(await run()).toMatchObject({ error: expect.stringContaining('Check API key') });
    expect(post).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

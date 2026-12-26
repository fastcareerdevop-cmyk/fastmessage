import { expect, it } from 'vitest';
import { parseMessageEvents } from '../services/messageReport.js';

const meta = (value: unknown) => ({ entry: [{ changes: [{ value }] }] });

it('reads statuses in Meta and flat shapes', () => {
  expect(parseMessageEvents(meta({ statuses: [{ id: 'wamid.1', status: 'read', timestamp: '1766140000', recipient_id: '919876543210' }] })).statuses)
    .toMatchObject([{ ids: ['wamid.1'], status: 'read', at: new Date(1766140000000) }]);
  expect(parseMessageEvents({ event: 'message.status', data: { message_id: 'm1', status: 'delivered', recipient: '919876543210' } }).statuses)
    .toMatchObject([{ ids: ['m1'], status: 'delivered' }]);
});

it('reads typed replies, but not taps or our own outgoing messages', () => {
  const contacts = [{ wa_id: '919876543210' }];
  expect(parseMessageEvents(meta({ contacts, messages: [{ from: '919876543210', id: 'in1', type: 'text', text: { body: 'Fees kitni hai?' }, context: { id: 'wamid.1' } }] })).replies)
    .toMatchObject([{ from: '919876543210', text: 'Fees kitni hai?', messageId: 'in1', contextId: 'wamid.1' }]);
  expect(parseMessageEvents({ event: 'message.received', data: { phone: '98765 43210', message_id: 'in2', message_type: 'text', text: 'ok' } }).replies)
    .toMatchObject([{ from: '919876543210', text: 'ok' }]);
  expect(parseMessageEvents(meta({ contacts, messages: [{ from: '919876543210', id: 'in3', type: 'button', button: { text: 'Yes' } }] })).replies).toEqual([]);
  expect(parseMessageEvents({ event: 'message.sent', data: { direction: 'outbound', phone: '9876543210', message_id: 'o1', message_type: 'text', text: 'Hello' } }).replies).toEqual([]);
});

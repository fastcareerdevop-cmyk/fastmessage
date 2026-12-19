import { describe, expect, it } from 'vitest';
import { parseButtonClicks } from '../services/buttonClicks.js';

describe('parseButtonClicks', () => {
  it('reads Meta-style template button replies', () => {
    const body = { entry: [{ changes: [{ value: {
      contacts: [{ wa_id: '919876543210' }],
      messages: [{ from: '919876543210', id: 'wamid.X', timestamp: '1766140000', type: 'button',
        context: { id: 'wamid.SENT' }, button: { text: 'Yes, interested', payload: 'YES' } }],
    } }] }] };
    const [c] = parseButtonClicks(body);
    expect(c).toMatchObject({ from: '919876543210', button: 'Yes, interested', payload: 'YES', contextId: 'wamid.SENT', messageId: 'wamid.X' });
  });

  it('reads interactive replies and flat BSP shapes, ignores plain text', () => {
    expect(parseButtonClicks({ messages: [{ from: '9876543210', type: 'interactive',
      interactive: { button_reply: { id: 'b1', title: 'Book now' } } }] })[0]).toMatchObject({ from: '919876543210', button: 'Book now' });
    expect(parseButtonClicks({ event: 'message', data: { phone: '+91 98765 43210', message_type: 'button', text: 'Call me' } })[0])
      .toMatchObject({ from: '919876543210', button: 'Call me' });
    expect(parseButtonClicks({ data: { phone: '9876543210', message_type: 'text', text: 'hello' } })).toEqual([]);
  });
});

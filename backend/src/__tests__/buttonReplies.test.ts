import { describe, expect, it } from 'vitest';
import { pickRule, rulesSchema } from '../services/buttonReplies.js';

const rule = (o: any) => ({ id: o.id, name: '', enabled: true, templateName: '', buttonText: 'Yes', replyType: 'text', text: 'Hi', ...o });

describe('button reply rules', () => {
  it('prefers the rule for the tapped template over the fallback, ignoring case and off rules', () => {
    const rules = rulesSchema.parse([
      rule({ id: 'any' }),
      rule({ id: 'promo', templateName: 'promo_img', buttonText: 'yes ' }),
      rule({ id: 'off', templateName: 'other', enabled: false }),
    ]);
    expect(pickRule(rules, 'YES', 'promo_img')?.id).toBe('promo');
    expect(pickRule(rules, 'Yes', 'fastupdate2')?.id).toBe('any');
    expect(pickRule(rules, 'Yes', 'other')?.id).toBe('any');
    expect(pickRule(rules, 'No', 'promo_img')).toBeUndefined();
  });

  it('rejects incomplete rules and non-https header links', () => {
    expect(rulesSchema.safeParse([rule({ id: 'a', text: ' ' })]).success).toBe(false);
    expect(rulesSchema.safeParse([rule({ id: 'b', replyType: 'template', text: undefined })]).success).toBe(false);
    expect(rulesSchema.safeParse([rule({ id: 'c', replyType: 'template', templateId: 't1', headerUrl: 'http://x/y.png' })]).success).toBe(false);
    expect(rulesSchema.safeParse([rule({ id: 'd', replyType: 'template', templateId: 't1', values: { '1': '{{student_name}}' } })]).success).toBe(true);
  });
});

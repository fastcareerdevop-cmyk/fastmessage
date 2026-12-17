import { it, expect } from 'vitest';
import { renderTemplateText, positionalPlaceholders, recipientTemplateValues } from '../utils/validators.js';

it('fills {{n}} from campaign values, which may use student fields', () => {
  const body = '{{1}}\n📌 {{2}} {{3}}';
  expect(positionalPlaceholders(body)).toEqual(['1', '2', '3']);
  expect(renderTemplateText(body, {
    studentName: 'Riya', templateValues: { '1': 'Hello {{student_name}}', '2': 'Fee Collected' },
  })).toBe('Hello Riya\n📌 Fee Collected {{3}}');
});

it('uses each student\'s sheet row over the shared values', () => {
  const criteria = {
    templateValues: { '1': '{{student_name}}', '2': 'Rs 100' },
    templateValuesByMobile: { '919876543210': { '2': 'Rs 12348', '3': '13/01/2026' } },
  };
  const own = recipientTemplateValues(criteria, '09876543210');
  expect(own).toEqual({ '1': '{{student_name}}', '2': 'Rs 12348', '3': '13/01/2026' });
  expect(renderTemplateText('Hi {{1}}, paid {{2}} on {{3}}', { studentName: 'Riya', templateValues: own }))
    .toBe('Hi Riya, paid Rs 12348 on 13/01/2026');
  expect(recipientTemplateValues(criteria, '9123456789')).toEqual({ '1': '{{student_name}}', '2': 'Rs 100' });
});

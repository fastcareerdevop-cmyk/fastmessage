import { it, expect } from 'vitest';
import { renderTemplateText, positionalPlaceholders } from '../utils/validators.js';

it('fills {{n}} from campaign values, which may use student fields', () => {
  const body = '{{1}}\n📌 {{2}} {{3}}';
  expect(positionalPlaceholders(body)).toEqual(['1', '2', '3']);
  expect(renderTemplateText(body, {
    studentName: 'Riya', templateValues: { '1': 'Hello {{student_name}}', '2': 'Fee Collected' },
  })).toBe('Hello Riya\n📌 Fee Collected {{3}}');
});

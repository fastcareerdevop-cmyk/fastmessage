import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { closeDatabase, getPrisma, initDatabase } from '../config/db.js';
import { signAuthToken } from '../middleware/auth.js';
import { setMessagingTransportOverride } from '../services/messagingService.js';

const app = createApp();
const emails = ['otp-one@example.invalid', 'otp-two@example.invalid'];
let ids: string[] = [];
let mails: Array<{ to: string; code: string }> = [];
let works = true;

const post = (path: string, body: object = {}, who = 0) => request(app).post('/api' + path)
  .set('Authorization', 'Bearer ' + signAuthToken({ id: ids[who], email: 'old-address@example.invalid', firstName: 'T', lastName: 'T', role: 'admin' })).send(body);
const ask = (who = 0) => post('/auth/export-otp', {}, who);
const audience = (otp?: unknown, who = 0) => post('/campaigns/audience/export', { filterCriteria: { city: 'Indore' }, otp }, who);
const age = (seconds: number) => getPrisma().$executeRawUnsafe(
  `UPDATE export_otps SET sent_at = sent_at - INTERVAL ${seconds} SECOND, expires_at = expires_at - INTERVAL ${seconds} SECOND WHERE user_id = ?`, ids[0]);

beforeAll(async () => {
  await initDatabase();
  const prisma = getPrisma();
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  ids = [];
  for (const email of emails) ids.push((await prisma.user.create({ data: { firstName: 'T', lastName: 'T', email, password: '-', role: 'admin' } })).id);
  setMessagingTransportOverride({ sendEmail: async (m) => {
    if (!works) return { success: false, errorMessage: 'no SMTP' };
    mails.push({ to: m.toEmail, code: /\b\d{6}\b/.exec(m.textBody)![0] });
    return { success: true };
  } });
  await ask();
});
beforeEach(async () => {
  works = true; mails = [];
  await getPrisma().$executeRawUnsafe('DELETE FROM export_otps WHERE user_id IN (?, ?)', ...ids);
});
afterAll(async () => {
  setMessagingTransportOverride(null);
  await getPrisma().$executeRawUnsafe('DELETE FROM export_otps WHERE user_id IN (?, ?)', ...ids);
  await getPrisma().user.deleteMany({ where: { id: { in: ids } } });
  await closeDatabase();
});

it('gives no student file without a code', async () => {
  for (const otp of [undefined, '', '12345', 123456, { a: 1 }, '000000']) {
    expect((await audience(otp)).status).toBe(400);
    expect((await post('/reports/messages/export', { otp })).status).toBe(400);
  }
  expect((await request(app).post('/api/auth/export-otp')).status).toBe(401);
});

it('emails the code to the account address and accepts it for one download only', async () => {
  const sent = await ask();
  expect(sent.body).toMatchObject({ sent: true, email: 'ot***@example.invalid' });
  expect(mails.map((m) => m.to)).toEqual([emails[0]]);
  expect(JSON.stringify(sent.body)).not.toContain(mails[0].code);
  // Another admin cannot use it.
  await ask(1);
  if (mails[0].code !== mails[1].code) expect((await audience(mails[0].code, 1)).status).toBe(400);

  const file = await audience(mails[0].code);
  expect(file.status).toBe(200);
  expect(file.headers['content-type']).toContain('spreadsheetml.sheet');
  expect((await audience(mails[0].code)).status).toBe(400);

  // The next download gets a new code at once.
  expect((await ask()).body.sent).toBe(true);
  const report = await post('/reports/messages/export', { otp: mails.at(-1)!.code });
  expect(report.status).toBe(200);
  expect(Array.isArray(report.body.rows)).toBe(true);
});

it('gives one file when the same code arrives several times at once', async () => {
  await ask();
  const results = await Promise.all([1, 2, 3, 4].map(() => audience(mails[0].code)));
  expect(results.filter((r) => r.status === 200).length).toBe(1);
});

it('stops after five wrong codes and after five minutes', async () => {
  await ask();
  const wrong = mails[0].code === '111111' ? '222222' : '111111';
  await Promise.all(Array.from({ length: 8 }, () => audience(wrong)));
  expect((await audience(mails[0].code)).status).toBe(400);
  await age(61);
  expect((await ask()).body.sent).toBe(true);
  await age(301);
  expect((await audience(mails[1].code)).body.message).toContain('expired');
});

it('sends one email for repeated clicks, and lets the admin retry when the email fails', async () => {
  const both = await Promise.all([ask(), ask()]);
  expect(both.map((r) => r.body.sent).sort()).toEqual([false, true]);
  expect(mails.length).toBe(1);
  await age(61);
  works = false;
  expect((await ask()).status).toBe(502);
  works = true;
  expect((await ask()).body.sent).toBe(true);
});

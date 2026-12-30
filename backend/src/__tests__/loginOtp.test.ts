import bcrypt from 'bcrypt';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { closeDatabase, getPrisma, initDatabase } from '../config/db.js';
import { signAuthToken } from '../middleware/auth.js';
import { setMessagingTransportOverride } from '../services/messagingService.js';
import { sendOtp } from '../services/otp.js';

const app = createApp();
const email = 'login-otp@example.invalid';
const password = 'test-only-password';
let id = '';
let codes: string[] = [];
let works = true;

const login = (pass = password) => request(app).post('/api/auth/login').send({ email, password: pass });
const verify = (step: unknown, otp: unknown) => request(app).post('/api/auth/login/verify').send({ step, otp });
const me = (token: string) => request(app).get('/api/auth/me').set('Authorization', 'Bearer ' + token);

beforeAll(async () => {
  await initDatabase();
  await getPrisma().user.deleteMany({ where: { email } });
  id = (await getPrisma().user.create({ data: { firstName: 'T', lastName: 'T', email, password: await bcrypt.hash(password, 4), role: 'admin' } })).id;
  setMessagingTransportOverride({ sendEmail: async (m) => {
    if (!works) return { success: false, errorMessage: 'no SMTP' };
    codes.push(/\b\d{6}\b/.exec(m.textBody)![0]);
    return { success: true };
  } });
  await sendOtp('login', id);
});
const clear = () => getPrisma().$executeRawUnsafe('DELETE FROM export_otps WHERE user_id IN (?, ?)', id, 'login:' + id);
beforeEach(async () => { works = true; codes = []; await clear(); await getPrisma().user.update({ where: { id }, data: { isActive: true } }); });
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  setMessagingTransportOverride(null);
  await clear();
  await getPrisma().user.deleteMany({ where: { id } });
  await closeDatabase();
});

it('gives a login only after the password and the emailed code', async () => {
  expect((await login('wrong')).status).toBe(401);
  expect(codes.length).toBe(0);
  const first = await login();
  expect(first.body).toMatchObject({ otpRequired: true, sent: true, email: 'lo***@example.invalid' });
  expect(first.body.token).toBeUndefined();
  expect(JSON.stringify(first.body)).not.toContain(codes[0]);
  // The half-finished login opens nothing.
  expect((await me(first.body.step)).status).toBe(401);
  expect((await verify(first.body.step, codes[0] === '111111' ? '222222' : '111111')).status).toBe(400);
  const done = await verify(first.body.step, codes[0]);
  expect(done.status).toBe(200);
  expect((await me(done.body.token)).body.user.email).toBe(email);
  expect((await verify(first.body.step, codes[0])).status).toBe(400);
});

it('needs the password step: a code alone, or a login token in its place, is refused', async () => {
  await login();
  const token = signAuthToken({ id, email, firstName: 'T', lastName: 'T', role: 'admin' });
  for (const step of [undefined, '', id, token]) expect((await verify(step, codes[0])).status).toBe(400);
});

it('keeps login codes and download codes apart', async () => {
  const { body } = await login();
  await sendOtp('export', id);
  if (codes[0] !== codes[1]) expect((await verify(body.step, codes[1])).status).toBe(400);
  expect((await verify(body.step, codes[0])).status).toBe(200);
});

it('refuses an account that was switched off meanwhile', async () => {
  const { body } = await login();
  await getPrisma().user.update({ where: { id }, data: { isActive: false } });
  expect((await verify(body.step, codes[0])).status).toBe(403);
});

it('says when the email fails, and LOGIN_OTP=off lets the admin in to repair it', async () => {
  works = false;
  const failed = await login();
  expect(failed.status).toBe(502);
  expect(failed.body.step).toBeUndefined();
  vi.stubEnv('LOGIN_OTP', 'off');
  expect((await login('wrong')).status).toBe(401);
  expect((await login()).body.token).toBeTruthy();
});

import crypto from 'crypto';
import { getPrisma } from '../config/db.js';
import { env } from '../config/env.js';
import { sendEmailMessage } from './messagingService.js';

// Signing in, and every Excel file with student data, needs a code that was emailed to the admin.
const MINUTES = 5;
const TRIES = 5;
const RESEND_SECONDS = 60;

let tableReady = false;
async function ensureTable() {
  if (tableReady) return;
  await getPrisma().$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS export_otps (
    user_id VARCHAR(191) PRIMARY KEY, code_hash VARCHAR(64) NOT NULL, tries INT NOT NULL,
    sent_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NOT NULL) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  tableReady = true;
}

const refuse = (status: number, message: string) => Object.assign(new Error(message), { status });
const hash = (owner: string, code: string) => crypto.createHmac('sha256', env.jwtSecret).update(owner + ':' + code).digest('hex');
// A login code and a download code are kept apart, so one never works as the other.
type Purpose = 'login' | 'export';
const ownerOf = (purpose: Purpose, userId: string) => (purpose === 'login' ? 'login:' : '') + userId;
const mask = (email: string) => email.replace(/^(.{1,2})[^@]*/, '$1***');

// Emails a new code. Within a minute of the last unused one, that one stays valid and nothing is sent.
export async function sendOtp(purpose: Purpose, userId: string): Promise<{ email: string; sent: boolean; resendIn: number }> {
  const prisma = getPrisma();
  // The address comes from the account as it is now, not from the login token.
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.isActive) throw refuse(403, 'This admin account is not active');
  await ensureTable();

  const code = String(crypto.randomInt(1000000)).padStart(6, '0');
  const owner = ownerOf(purpose, userId);
  const codeHash = hash(owner, code);
  await prisma.$executeRawUnsafe(
    `INSERT IGNORE INTO export_otps (user_id, code_hash, tries, sent_at, expires_at) VALUES (?, '', 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`, owner);
  // One statement decides, so two clicks at the same time send one email.
  const changed = await prisma.$executeRawUnsafe(
    `UPDATE export_otps SET code_hash = ?, tries = 0, sent_at = UTC_TIMESTAMP(3), expires_at = UTC_TIMESTAMP(3) + INTERVAL ${MINUTES} MINUTE
     WHERE user_id = ? AND (code_hash = '' OR sent_at <= UTC_TIMESTAMP(3) - INTERVAL ${RESEND_SECONDS} SECOND)`, codeHash, owner);
  if (!changed) {
    const [row] = await prisma.$queryRawUnsafe<Array<{ age: unknown }>>(
      'SELECT TIMESTAMPDIFF(SECOND, sent_at, UTC_TIMESTAMP(3)) AS age FROM export_otps WHERE user_id = ?', owner);
    return { email: mask(user.email), sent: false, resendIn: Math.max(1, RESEND_SECONDS - Number(row?.age ?? 0)) };
  }

  const result = await sendEmailMessage({
    toEmail: user.email,
    subject: purpose === 'login' ? 'FastMessage: OTP for admin login' : 'FastMessage: OTP for Excel download',
    textBody: `Your OTP to ${purpose === 'login' ? 'sign in to the admin panel' : 'download the Excel file'} is ${code}\n\nIt works once and for ${MINUTES} minutes. Do not share it with anyone.\n\nIf you did not ask for this, someone else ${purpose === 'login' ? 'knows your admin password' : 'is signed in to your admin account'}: change the password.`,
  });
  if (!result.success) {
    await prisma.$executeRawUnsafe(`UPDATE export_otps SET code_hash = '' WHERE user_id = ? AND code_hash = ?`, owner, codeHash);
    console.error('OTP email failed:', result.errorMessage);
    throw refuse(502, 'The OTP email could not be sent. Check the Email SMTP details in Communication Settings.');
  }
  return { email: mask(user.email), sent: true, resendIn: RESEND_SECONDS };
}

// Uses the code up, so each login or download needs a new one. Throws when it is wrong, used, expired or tried too often.
export async function useOtp(purpose: Purpose, userId: string, code: unknown): Promise<void> {
  const given = typeof code === 'string' ? code.trim() : '';
  if (!/^\d{6}$/.test(given)) throw refuse(400, 'Enter the 6-digit OTP from your email');
  await ensureTable();
  const prisma = getPrisma();
  const owner = ownerOf(purpose, userId);
  // The try is counted before the code is compared, so parallel guesses cannot get past the limit.
  const counted = await prisma.$executeRawUnsafe(
    `UPDATE export_otps SET tries = tries + 1 WHERE user_id = ? AND code_hash <> '' AND tries < ${TRIES} AND expires_at > UTC_TIMESTAMP(3)`, owner);
  if (!counted) throw refuse(400, 'This OTP has expired. Ask for a new one.');
  const used = await prisma.$executeRawUnsafe(
    `UPDATE export_otps SET code_hash = '' WHERE user_id = ? AND code_hash = ?`, owner, hash(owner, given));
  if (!used) throw refuse(400, 'Wrong OTP. Check the latest email and try again.');
}

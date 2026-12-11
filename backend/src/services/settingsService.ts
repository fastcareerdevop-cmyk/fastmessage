import nodemailer from 'nodemailer';
import axios from 'axios';
import { getPrisma } from '../config/db.js';
import { env } from '../config/env.js';
import { decryptSecret, encryptSecret, maskSecret } from '../utils/crypto.js';

export interface DecryptedCommunicationConfig {
  whatsappBusinessAccountId: string;
  whatsappPhoneNumberId: string;
  whatsappAccessToken: string;
  whatsappApiVersion: string;
  whatsappProvider: string;
  whatsappWebhookUrl: string;
  whatsappWebhookVerifyToken: string;
  whatsappRateLimitPerSec: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpPassword: string;
  senderName: string;
  senderEmail: string;
  emailRateLimitPerSec: number;
}

export async function getDecryptedSettings(): Promise<DecryptedCommunicationConfig> {
  const prisma = getPrisma();
  let row = await prisma.communicationSetting.findUnique({ where: { id: 'default' } });

  if (!row) {
    row = await prisma.communicationSetting.create({
      data: {
        id: 'default',
        whatsappApiVersion: env.whatsappApiVersion || 'v21.0',
        whatsappProvider: env.whatsappProvider || 'cloud_api',
        whatsappPhoneNumberId: env.whatsappPhoneNumberId || null,
        whatsappAccessTokenEnc: env.whatsappAccessToken
          ? encryptSecret(env.whatsappAccessToken)
          : null,
        whatsappWebhookUrl: env.whatsappWebhookUrl || null,
        smtpHost: env.smtpHost || null,
        smtpPort: env.smtpPort || 587,
        smtpSecure: env.smtpSecure,
        smtpUsername: env.smtpUser || null,
        smtpPasswordEnc: env.smtpPass ? encryptSecret(env.smtpPass) : null,
        senderName: 'FAST India',
        senderEmail: env.smtpUser || 'noreply@fastcareers.in',
      },
    });
  }

  return {
    whatsappBusinessAccountId: row.whatsappBusinessAccountId || '',
    whatsappPhoneNumberId: row.whatsappPhoneNumberId || env.whatsappPhoneNumberId || '',
    whatsappAccessToken:
      decryptSecret(row.whatsappAccessTokenEnc) || env.whatsappAccessToken || '',
    whatsappApiVersion: row.whatsappApiVersion || env.whatsappApiVersion || 'v21.0',
    whatsappProvider: row.whatsappProvider || env.whatsappProvider || 'cloud_api',
    whatsappWebhookUrl: row.whatsappWebhookUrl || env.whatsappWebhookUrl || '',
    whatsappWebhookVerifyToken:
      row.whatsappWebhookVerifyToken || 'fastmessage_webhook_verify_2026',
    whatsappRateLimitPerSec: row.whatsappRateLimitPerSec || 10,
    smtpHost: row.smtpHost || env.smtpHost || '',
    smtpPort: row.smtpPort || env.smtpPort || 587,
    smtpSecure: row.smtpSecure,
    smtpUsername: row.smtpUsername || env.smtpUser || '',
    smtpPassword: decryptSecret(row.smtpPasswordEnc) || env.smtpPass || '',
    senderName: row.senderName || 'FAST India',
    senderEmail: row.senderEmail || env.smtpUser || 'noreply@fastcareers.in',
    emailRateLimitPerSec: row.emailRateLimitPerSec || 10,
  };
}

export async function getPublicSettings() {
  const cfg = await getDecryptedSettings();
  return {
    whatsappBusinessAccountId: cfg.whatsappBusinessAccountId,
    whatsappPhoneNumberId: cfg.whatsappPhoneNumberId,
    whatsappAccessTokenMasked: maskSecret(cfg.whatsappAccessToken),
    hasWhatsappAccessToken: Boolean(cfg.whatsappAccessToken),
    whatsappApiVersion: cfg.whatsappApiVersion,
    whatsappProvider: cfg.whatsappProvider,
    whatsappWebhookUrl: cfg.whatsappWebhookUrl,
    whatsappWebhookVerifyToken: cfg.whatsappWebhookVerifyToken,
    whatsappRateLimitPerSec: cfg.whatsappRateLimitPerSec,
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpSecure: cfg.smtpSecure,
    smtpUsername: cfg.smtpUsername,
    smtpPasswordMasked: maskSecret(cfg.smtpPassword),
    hasSmtpPassword: Boolean(cfg.smtpPassword),
    senderName: cfg.senderName,
    senderEmail: cfg.senderEmail,
    emailRateLimitPerSec: cfg.emailRateLimitPerSec,
  };
}

export interface UpdateSettingsInput {
  whatsappBusinessAccountId?: string;
  whatsappPhoneNumberId?: string;
  whatsappAccessToken?: string;
  whatsappApiVersion?: string;
  whatsappProvider?: string;
  whatsappWebhookUrl?: string;
  whatsappWebhookVerifyToken?: string;
  whatsappRateLimitPerSec?: number;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUsername?: string;
  smtpPassword?: string;
  senderName?: string;
  senderEmail?: string;
  emailRateLimitPerSec?: number;
}

export async function updateSettings(input: UpdateSettingsInput) {
  const prisma = getPrisma();
  await getDecryptedSettings();

  const data: Record<string, unknown> = {};
  if (input.whatsappBusinessAccountId !== undefined)
    data.whatsappBusinessAccountId = input.whatsappBusinessAccountId.trim();
  if (input.whatsappPhoneNumberId !== undefined)
    data.whatsappPhoneNumberId = input.whatsappPhoneNumberId.trim();
  if (input.whatsappAccessToken && !input.whatsappAccessToken.includes('•')) {
    data.whatsappAccessTokenEnc = encryptSecret(input.whatsappAccessToken.trim());
  }
  if (input.whatsappApiVersion !== undefined)
    data.whatsappApiVersion = input.whatsappApiVersion.trim() || 'v21.0';
  if (input.whatsappProvider !== undefined)
    data.whatsappProvider = input.whatsappProvider.trim() || 'cloud_api';
  if (input.whatsappWebhookUrl !== undefined)
    data.whatsappWebhookUrl = input.whatsappWebhookUrl.trim();
  if (input.whatsappWebhookVerifyToken !== undefined)
    data.whatsappWebhookVerifyToken = input.whatsappWebhookVerifyToken.trim();
  if (input.whatsappRateLimitPerSec !== undefined)
    data.whatsappRateLimitPerSec = Math.max(1, Math.min(80, Number(input.whatsappRateLimitPerSec)));

  if (input.smtpHost !== undefined) data.smtpHost = input.smtpHost.trim();
  if (input.smtpPort !== undefined) data.smtpPort = Number(input.smtpPort) || 587;
  if (input.smtpSecure !== undefined) data.smtpSecure = Boolean(input.smtpSecure);
  if (input.smtpUsername !== undefined) data.smtpUsername = input.smtpUsername.trim();
  if (input.smtpPassword && !input.smtpPassword.includes('•')) {
    data.smtpPasswordEnc = encryptSecret(input.smtpPassword);
  }
  if (input.senderName !== undefined) data.senderName = input.senderName.trim() || 'FAST India';
  if (input.senderEmail !== undefined) data.senderEmail = input.senderEmail.trim();
  if (input.emailRateLimitPerSec !== undefined)
    data.emailRateLimitPerSec = Math.max(1, Math.min(50, Number(input.emailRateLimitPerSec)));

  await prisma.communicationSetting.update({
    where: { id: 'default' },
    data,
  });

  return getPublicSettings();
}

export async function verifySmtpConnection(): Promise<{ ok: boolean; message: string }> {
  const cfg = await getDecryptedSettings();
  if (!cfg.smtpHost || !cfg.smtpUsername || !cfg.smtpPassword) {
    return { ok: false, message: 'SMTP host, username, and password are required.' };
  }
  try {
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      secure: cfg.smtpSecure,
      auth: {
        user: cfg.smtpUsername,
        pass: cfg.smtpPassword,
      },
      connectionTimeout: 8000,
    });
    await transporter.verify();
    return { ok: true, message: 'SMTP connection verified successfully.' };
  } catch (err: any) {
    return { ok: false, message: err?.message || 'SMTP verification failed.' };
  }
}

export async function verifyWhatsappConnection(): Promise<{ ok: boolean; message: string }> {
  const cfg = await getDecryptedSettings();
  if (cfg.whatsappProvider === 'webhook') {
    if (!cfg.whatsappWebhookUrl) {
      return { ok: false, message: 'WhatsApp webhook URL is not configured.' };
    }
    return { ok: true, message: 'WhatsApp webhook URL is configured.' };
  }

  if (!cfg.whatsappPhoneNumberId || !cfg.whatsappAccessToken) {
    return { ok: false, message: 'Phone Number ID and Access Token are required.' };
  }
  try {
    const url = `https://graph.facebook.com/${cfg.whatsappApiVersion}/${cfg.whatsappPhoneNumberId}`;
    const res = await axios.get(url, {
      headers: { Authorization: `Bearer ${cfg.whatsappAccessToken}` },
      timeout: 8000,
    });
    return {
      ok: true,
      message: `Connected to WhatsApp Phone ID ${res.data?.id || cfg.whatsappPhoneNumberId}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.response?.data?.error?.message || err?.message || 'WhatsApp verification failed.',
    };
  }
}

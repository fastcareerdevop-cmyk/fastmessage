import axios from 'axios';
import nodemailer from 'nodemailer';
import { getDecryptedSettings } from './settingsService.js';
import { normalizeMobile } from '../utils/validators.js';

export interface SendMessageResult {
  success: boolean;
  providerMessageId?: string;
  errorMessage?: string;
  isTemporaryError?: boolean;
  rawResponse?: unknown;
}

export interface WhatsAppPayload {
  toMobile: string;
  textBody: string;
  templateName?: string | null;
  languageCode?: string | null;
  variables?: string[];
}

export interface EmailPayload {
  toEmail: string;
  subject: string;
  textBody: string;
  htmlBody?: string | null;
  attachments?: Array<{ filename: string; path?: string; href?: string }>;
}

export interface MessagingTransportOverride {
  sendWhatsApp?: (payload: WhatsAppPayload) => Promise<SendMessageResult>;
  sendEmail?: (payload: EmailPayload) => Promise<SendMessageResult>;
}

let transportOverride: MessagingTransportOverride | null = null;

export function setMessagingTransportOverride(override: MessagingTransportOverride | null) {
  transportOverride = override;
}

export async function sendWhatsAppMessage(payload: WhatsAppPayload): Promise<SendMessageResult> {
  if (transportOverride?.sendWhatsApp) {
    return transportOverride.sendWhatsApp(payload);
  }

  const cfg = await getDecryptedSettings();
  const normalized = normalizeMobile(payload.toMobile);
  if (!normalized) {
    return {
      success: false,
      errorMessage: 'Invalid or missing WhatsApp mobile number',
      isTemporaryError: false,
    };
  }

  // Sandbox mode allows safe end-to-end campaign verification without live Meta tokens
  if (cfg.whatsappProvider === 'sandbox') {
    return {
      success: true,
      providerMessageId: `wamid.sandbox.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`,
      rawResponse: { mode: 'sandbox', to: normalized, template: payload.templateName || 'text' },
    };
  }

  if (cfg.whatsappProvider === 'webhook') {
    if (!cfg.whatsappWebhookUrl) {
      return {
        success: false,
        errorMessage: 'WhatsApp webhook URL is not configured in Communication Settings',
        isTemporaryError: false,
      };
    }
    try {
      const res = await axios.post(
        cfg.whatsappWebhookUrl,
        {
          phone: normalized,
          message: payload.textBody,
          templateName: payload.templateName || undefined,
          variables: payload.variables || [],
        },
        { timeout: 12000 }
      );
      return {
        success: true,
        providerMessageId: res.data?.messageId || res.data?.id || `wh.${Date.now()}`,
        rawResponse: res.data,
      };
    } catch (err: any) {
      const status = err?.response?.status;
      return {
        success: false,
        errorMessage: err?.response?.data?.message || err?.message || 'Webhook delivery failed',
        isTemporaryError: !status || status >= 500 || status === 429,
        rawResponse: err?.response?.data,
      };
    }
  }

  // Official WhatsApp Business Cloud API
  if (!cfg.whatsappPhoneNumberId || !cfg.whatsappAccessToken) {
    return {
      success: false,
      errorMessage:
        'WhatsApp Business Cloud API credentials (Phone Number ID & Access Token) are not configured',
      isTemporaryError: false,
    };
  }

  const endpoint = `https://graph.facebook.com/${cfg.whatsappApiVersion}/${cfg.whatsappPhoneNumberId}/messages`;

  // Use approved template when templateName is configured, otherwise session text
  const body = payload.templateName
    ? {
        messaging_product: 'whatsapp',
        to: normalized,
        type: 'template',
        template: {
          name: payload.templateName,
          language: { code: payload.languageCode || 'en' },
          ...(payload.variables && payload.variables.length > 0
            ? {
                components: [
                  {
                    type: 'body',
                    parameters: payload.variables.map((v) => ({ type: 'text', text: v })),
                  },
                ],
              }
            : {}),
        },
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: normalized,
        type: 'text',
        text: { preview_url: false, body: payload.textBody },
      };

  try {
    const res = await axios.post(endpoint, body, {
      headers: {
        Authorization: `Bearer ${cfg.whatsappAccessToken}`,
        'Content-Type': 'application/json',
      },
      timeout: 12000,
    });
    const messageId = res.data?.messages?.[0]?.id;
    return {
      success: true,
      providerMessageId: messageId || `wamid.${Date.now()}`,
      rawResponse: res.data,
    };
  } catch (err: any) {
    const status = err?.response?.status;
    const apiErr = err?.response?.data?.error?.message || err?.message;
    return {
      success: false,
      errorMessage: apiErr || 'WhatsApp Cloud API request failed',
      isTemporaryError: !status || status >= 500 || status === 429,
      rawResponse: err?.response?.data,
    };
  }
}

export async function sendEmailMessage(payload: EmailPayload): Promise<SendMessageResult> {
  if (transportOverride?.sendEmail) {
    return transportOverride.sendEmail(payload);
  }

  const cfg = await getDecryptedSettings();
  if (!cfg.smtpHost || !cfg.smtpUsername || !cfg.smtpPassword) {
    return {
      success: false,
      errorMessage: 'SMTP credentials are not configured in Communication Settings',
      isTemporaryError: false,
    };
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
      connectionTimeout: 12000,
    });

    const info = await transporter.sendMail({
      from: `"${cfg.senderName}" <${cfg.senderEmail || cfg.smtpUsername}>`,
      to: payload.toEmail,
      subject: payload.subject,
      text: payload.textBody,
      html: payload.htmlBody || undefined,
      attachments: payload.attachments?.map((att) => ({
        filename: att.filename,
        path: att.path || att.href,
      })),
    });

    return {
      success: true,
      providerMessageId: info.messageId,
      rawResponse: { accepted: info.accepted, response: info.response },
    };
  } catch (err: any) {
    const code = String(err?.code || '');
    const isTransient =
      code === 'ETIMEDOUT' ||
      code === 'ECONNECTION' ||
      code === 'ECONNRESET' ||
      err?.responseCode === 421 ||
      err?.responseCode === 450;
    return {
      success: false,
      errorMessage: err?.message || 'SMTP email delivery failed',
      isTemporaryError: isTransient,
    };
  }
}

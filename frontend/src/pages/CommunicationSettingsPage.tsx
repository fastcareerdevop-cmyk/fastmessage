import React, { useEffect, useState } from 'react';
import { Save, MessageCircle, Mail, CheckCircle, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { campaignApi } from '../services/api';

export const CommunicationSettingsPage: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingWa, setTestingWa] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);

  const [form, setForm] = useState({
    whatsappProvider: 'cloud_api',
    whatsappBusinessAccountId: '',
    whatsappPhoneNumberId: '',
    whatsappAccessToken: '',
    whatsappApiVersion: 'v21.0',
    whatsappWebhookUrl: '',
    whatsappWebhookVerifyToken: '',
    whatsappRateLimitPerSec: 10,
    smtpHost: '',
    smtpPort: 587,
    smtpSecure: false,
    smtpUsername: '',
    smtpPassword: '',
    senderName: 'FAST India',
    senderEmail: '',
    emailRateLimitPerSec: 10,
  });
  const [hasWaToken, setHasWaToken] = useState(false);
  const [hasSmtpPass, setHasSmtpPass] = useState(false);

  useEffect(() => {
    campaignApi
      .getSettings()
      .then((s) => {
        setForm({
          whatsappProvider: s.whatsappProvider || 'cloud_api',
          whatsappBusinessAccountId: s.whatsappBusinessAccountId || '',
          whatsappPhoneNumberId: s.whatsappPhoneNumberId || '',
          whatsappAccessToken: s.whatsappAccessTokenMasked || '',
          whatsappApiVersion: s.whatsappApiVersion || 'v21.0',
          whatsappWebhookUrl: s.whatsappWebhookUrl || '',
          whatsappWebhookVerifyToken: s.whatsappWebhookVerifyToken || '',
          whatsappRateLimitPerSec: s.whatsappRateLimitPerSec || 10,
          smtpHost: s.smtpHost || '',
          smtpPort: s.smtpPort || 587,
          smtpSecure: Boolean(s.smtpSecure),
          smtpUsername: s.smtpUsername || '',
          smtpPassword: s.smtpPasswordMasked || '',
          senderName: s.senderName || 'FAST India',
          senderEmail: s.senderEmail || '',
          emailRateLimitPerSec: s.emailRateLimitPerSec || 10,
        });
        setHasWaToken(s.hasWhatsappAccessToken);
        setHasSmtpPass(s.hasSmtpPassword);
      })
      .catch(() => toast.error('Failed to load communication settings'))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await campaignApi.updateSettings(form);
      setHasWaToken(updated.hasWhatsappAccessToken);
      setHasSmtpPass(updated.hasSmtpPassword);
      setForm((prev) => ({
        ...prev,
        whatsappAccessToken: updated.whatsappAccessTokenMasked || '',
        smtpPassword: updated.smtpPasswordMasked || '',
      }));
      toast.success('Communication settings saved securely');
    } catch {
      toast.error('Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleTestWa = async () => {
    setTestingWa(true);
    try {
      const res = await campaignApi.testWhatsappSettings();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    } catch {
      toast.error('WhatsApp test failed');
    } finally {
      setTestingWa(false);
    }
  };

  const handleTestEmail = async () => {
    setTestingEmail(true);
    try {
      const res = await campaignApi.testEmailSettings();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    } catch {
      toast.error('SMTP test failed');
    } finally {
      setTestingEmail(false);
    }
  };

  if (loading) {
    return <div className="py-12 text-center text-sm text-slate-500">Loading settings...</div>;
  }

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Communication Settings</h1>
          <p className="text-sm text-slate-500">
            Configure WhatsApp Business Cloud API and Email SMTP credentials. Secrets are encrypted
            at rest on the backend.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm disabled:opacity-60"
        >
          <Save size={16} /> {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </div>

      {/* WhatsApp Section */}
      <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <MessageCircle size={18} />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                WhatsApp Business API Configuration
              </h2>
              <p className="text-xs text-slate-500">
                Official Meta Cloud API, custom Webhook, or Sandbox test mode.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleTestWa}
            disabled={testingWa}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-200"
          >
            <CheckCircle size={14} /> {testingWa ? 'Testing...' : 'Verify WhatsApp'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              WhatsApp Provider Mode
            </label>
            <select
              value={form.whatsappProvider}
              onChange={(e) => setForm({ ...form, whatsappProvider: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="cloud_api">Official Meta WhatsApp Cloud API</option>
              <option value="webhook">Webhook Provider (e.g. Teleobi)</option>
              <option value="sandbox">Sandbox Mode (Local Simulation)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">API Version</label>
            <input
              type="text"
              value={form.whatsappApiVersion}
              onChange={(e) => setForm({ ...form, whatsappApiVersion: e.target.value })}
              placeholder="v21.0"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              WhatsApp Business Account ID
            </label>
            <input
              type="text"
              value={form.whatsappBusinessAccountId}
              onChange={(e) => setForm({ ...form, whatsappBusinessAccountId: e.target.value })}
              placeholder="e.g., 104928471928374"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Phone Number ID
            </label>
            <input
              type="text"
              value={form.whatsappPhoneNumberId}
              onChange={(e) => setForm({ ...form, whatsappPhoneNumberId: e.target.value })}
              placeholder="e.g., 102938475610293"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Access Token {hasWaToken && <span className="text-emerald-600">(Configured)</span>}
            </label>
            <input
              type="password"
              value={form.whatsappAccessToken}
              onChange={(e) => setForm({ ...form, whatsappAccessToken: e.target.value })}
              placeholder="Paste new permanent Meta access token"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Rate Limit (Messages / Second)
            </label>
            <input
              type="number"
              min={1}
              max={80}
              value={form.whatsappRateLimitPerSec}
              onChange={(e) =>
                setForm({ ...form, whatsappRateLimitPerSec: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Webhook Endpoint / Provider URL
            </label>
            <input
              type="text"
              value={form.whatsappWebhookUrl}
              onChange={(e) => setForm({ ...form, whatsappWebhookUrl: e.target.value })}
              placeholder="https://your-domain.com/api/campaigns/webhooks/whatsapp"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Webhook Verify Token
            </label>
            <input
              type="text"
              value={form.whatsappWebhookVerifyToken}
              onChange={(e) => setForm({ ...form, whatsappWebhookVerifyToken: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
      </div>

      {/* Email SMTP Section */}
      <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Mail size={18} />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Email SMTP Configuration</h2>
              <p className="text-xs text-slate-500">
                Outgoing SMTP server credentials and sender identity.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleTestEmail}
            disabled={testingEmail}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg border border-blue-200"
          >
            <CheckCircle size={14} /> {testingEmail ? 'Verifying...' : 'Verify SMTP'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">SMTP Host</label>
            <input
              type="text"
              value={form.smtpHost}
              onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
              placeholder="smtp.gmail.com"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">SMTP Port</label>
              <input
                type="number"
                value={form.smtpPort}
                onChange={(e) => setForm({ ...form, smtpPort: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.smtpSecure}
                  onChange={(e) => setForm({ ...form, smtpSecure: e.target.checked })}
                />
                Use SSL/TLS (Port 465)
              </label>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              SMTP Username
            </label>
            <input
              type="text"
              value={form.smtpUsername}
              onChange={(e) => setForm({ ...form, smtpUsername: e.target.value })}
              placeholder="noreply@fastcareers.in"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              SMTP Password {hasSmtpPass && <span className="text-emerald-600">(Configured)</span>}
            </label>
            <input
              type="password"
              value={form.smtpPassword}
              onChange={(e) => setForm({ ...form, smtpPassword: e.target.value })}
              placeholder="Enter new SMTP password or app password"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Sender Name</label>
            <input
              type="text"
              value={form.senderName}
              onChange={(e) => setForm({ ...form, senderName: e.target.value })}
              placeholder="FAST India"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Sender Email</label>
            <input
              type="email"
              value={form.senderEmail}
              onChange={(e) => setForm({ ...form, senderEmail: e.target.value })}
              placeholder="noreply@fastcareers.in"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-50 p-3 rounded-lg border border-slate-200">
          <ShieldCheck size={16} className="text-indigo-600 shrink-0" />
          <span>
            API access tokens and SMTP passwords are encrypted with AES-256-GCM on the server and
            never exposed in plaintext to frontend responses.
          </span>
        </div>
      </div>
    </form>
  );
};

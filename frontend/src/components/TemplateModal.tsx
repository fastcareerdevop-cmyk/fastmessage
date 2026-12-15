import React, { useEffect, useState } from 'react';
import { X, Paperclip, Eye, Code, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { campaignApi } from '../services/api';
import type { ChannelType, MessageTemplate } from '../types/campaign';

const VARIABLES = [
  '{{student_name}}',
  '{{email}}',
  '{{mobile}}',
  '{{course}}',
  '{{city}}',
  '{{registration_id}}',
  '{{order_id}}',
  '{{enrollment_status}}',
  '{{date}}', '{{amount}}', '{{custom_message}}',
];

interface TemplateModalProps {
  open: boolean;
  mode: 'create' | 'edit' | 'view';
  initialChannel?: ChannelType;
  template?: MessageTemplate | null;
  onClose: () => void;
  onSaved: (tpl: MessageTemplate) => void;
}

export const TemplateModal: React.FC<TemplateModalProps> = ({
  open,
  mode,
  initialChannel = 'whatsapp',
  template,
  onClose,
  onSaved,
}) => {
  const isView = mode === 'view';
  const [channel, setChannel] = useState<ChannelType>(initialChannel);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Transactional');
  const [status, setStatus] = useState('Approved');
  const [subject, setSubject] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [htmlBody, setHtmlBody] = useState('');
  const [showHtmlPreview, setShowHtmlPreview] = useState(false);
  const [whatsappTemplateName, setWhatsappTemplateName] = useState('');
  const [whatsappLanguage, setWhatsappLanguage] = useState('en');
  const [attachments, setAttachments] = useState<
    Array<{ filename: string; url: string; mimeType?: string }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (template) {
      setChannel(template.channel);
      setName(template.name);
      setCategory(template.category || 'General');
      setStatus(template.status || 'Approved');
      setSubject(template.subject || '');
      setMessageBody(template.messageBody || '');
      setHtmlBody(template.htmlBody || '');
      setWhatsappTemplateName(
        template.whatsappTemplateName || template.providerTemplateId || ''
      );
      setWhatsappLanguage(template.whatsappLanguage || 'en');
      setAttachments(Array.isArray(template.attachments) ? template.attachments : []);
    } else {
      setChannel(initialChannel);
      setName('');
      setCategory('Transactional');
      setStatus(initialChannel === 'whatsapp' ? 'Approved' : 'Active');
      setSubject('');
      setMessageBody(
        'Hello {{student_name}},\n\nYour {{course}} enrollment details have been updated.\n\nThank you,\nFAST India'
      );
      setHtmlBody('');
      setWhatsappTemplateName('');
      setWhatsappLanguage('en');
      setAttachments([]);
    }
    setShowHtmlPreview(false);
  }, [open, template, initialChannel]);

  if (!open) return null;

  const insertVariable = (variable: string) => {
    if (isView) return;
    setMessageBody((prev) => `${prev}${prev.endsWith(' ') || prev === '' ? '' : ' '}${variable}`);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = await campaignApi.uploadAttachment(file);
      setAttachments((prev) => [...prev, uploaded]);
      toast.success(`Attached ${uploaded.filename}`);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Attachment upload failed');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isView) {
      onClose();
      return;
    }
    if (!name.trim() || !messageBody.trim()) {
      toast.error('Template name and message body are required');
      return;
    }
    if (channel === 'email' && !subject.trim()) {
      toast.error('Email subject is required');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        channel,
        category: category.trim(),
        status,
        subject: channel === 'email' ? subject.trim() : undefined,
        messageBody,
        htmlBody: channel === 'email' && htmlBody.trim() ? htmlBody : undefined,
        attachments: channel === 'email' ? attachments : undefined,
        providerTemplateId: channel === 'whatsapp' ? whatsappTemplateName.trim() : undefined,
        whatsappTemplateName: channel === 'whatsapp' ? whatsappTemplateName.trim() : undefined,
        whatsappLanguage: channel === 'whatsapp' ? whatsappLanguage.trim() || 'en' : undefined,
      };

      const saved =
        mode === 'edit' && template
          ? await campaignApi.updateTemplate(template.id, payload)
          : await campaignApi.createTemplate(payload);

      toast.success(mode === 'edit' ? 'Template updated' : 'Template created');
      onSaved(saved);
      onClose();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to save template');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              {mode === 'create'
                ? 'Create Message Template'
                : mode === 'edit'
                  ? 'Edit Message Template'
                  : 'Template Preview'}
            </h3>
            <p className="text-xs text-slate-500">
              Supports dynamic personalization variables for each student.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Channel</label>
              <select
                value={channel}
                disabled={isView || mode === 'edit'}
                onChange={(e) => setChannel(e.target.value as ChannelType)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
              >
                <option value="whatsapp">WhatsApp</option>
                <option value="email">Email</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
              <select
                value={category}
                disabled={isView}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
              >
                <option value="Transactional">Transactional</option>
                <option value="Reminder">Reminder</option>
                <option value="Academic">Academic</option>
                <option value="Onboarding">Onboarding</option>
                <option value="Promotional">Promotional</option>
                <option value="General">General</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
              <select
                value={status}
                disabled={isView}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
              >
                <option value="Approved">Approved</option>
                <option value="Active">Active</option>
                <option value="Pending">Pending</option>
                <option value="Draft">Draft</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Template Name *
            </label>
            <input
              type="text"
              value={name}
              disabled={isView}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., CA Inter Enrollment Confirmation"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
              required
            />
          </div>

          {channel === 'whatsapp' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-emerald-50/60 p-4 rounded-xl border border-emerald-100">
              <div>
                <label className="block text-xs font-semibold text-emerald-900 mb-1">
                  Approved WhatsApp Business Template Name / ID
                </label>
                <input
                  type="text"
                  value={whatsappTemplateName}
                  disabled={isView}
                  onChange={(e) => setWhatsappTemplateName(e.target.value)}
                  placeholder="e.g., fast_enrollment_update_v1"
                  className="w-full rounded-lg border border-emerald-200 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-emerald-900 mb-1">
                  Language Code
                </label>
                <input
                  type="text"
                  value={whatsappLanguage}
                  disabled={isView}
                  onChange={(e) => setWhatsappLanguage(e.target.value)}
                  placeholder="en"
                  className="w-full rounded-lg border border-emerald-200 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
                />
              </div>
            </div>
          )}

          {channel === 'email' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Email Subject *
              </label>
              <input
                type="text"
                value={subject}
                disabled={isView}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g., Welcome to FAST India — {{course}} Enrollment"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
                required
              />
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Message Body (Plain Text / WhatsApp Text) *
              </label>
              {!isView && (
                <span className="text-[11px] text-slate-500">Click variable to insert:</span>
              )}
            </div>
            {!isView && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {VARIABLES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => insertVariable(v)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-mono rounded-md bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200"
                  >
                    <Plus size={12} /> {v}
                  </button>
                ))}
              </div>
            )}
            <textarea
              rows={5}
              value={messageBody}
              disabled={isView}
              onChange={(e) => setMessageBody(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-sans disabled:bg-slate-100"
              required
            />
          </div>

          {channel === 'email' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700">
                    HTML Email Template (Optional)
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowHtmlPreview((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    {showHtmlPreview ? <Code size={14} /> : <Eye size={14} />}
                    {showHtmlPreview ? 'Edit HTML' : 'Preview HTML'}
                  </button>
                </div>

                {showHtmlPreview ? (
                  <div
                    className="border border-slate-200 rounded-lg p-4 bg-slate-50 min-h-[120px] text-sm"
                    dangerouslySetInnerHTML={{
                      __html: htmlBody || '<p class="text-slate-400">No HTML content provided.</p>',
                    }}
                  />
                ) : (
                  <textarea
                    rows={5}
                    value={htmlBody}
                    disabled={isView}
                    onChange={(e) => setHtmlBody(e.target.value)}
                    placeholder="<div><h2>Hello {{student_name}}</h2>...</div>"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono disabled:bg-slate-100"
                  />
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Email Attachments
                  </label>
                  {!isView && (
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 cursor-pointer">
                      <Paperclip size={14} />
                      {uploading ? 'Uploading...' : 'Add Attachment'}
                      <input type="file" className="hidden" onChange={handleFileUpload} />
                    </label>
                  )}
                </div>
                {attachments.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {attachments.map((att, idx) => (
                      <div
                        key={idx}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 text-xs text-slate-700"
                      >
                        <Paperclip size={12} />
                        <span>{att.filename}</span>
                        {!isView && (
                          <button
                            type="button"
                            onClick={() =>
                              setAttachments((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">No attachments added.</p>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              {isView ? 'Close' : 'Cancel'}
            </button>
            {!isView && (
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60"
              >
                {saving ? 'Saving...' : mode === 'edit' ? 'Save Changes' : 'Create Template'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};

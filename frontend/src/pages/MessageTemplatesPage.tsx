import React, { useEffect, useState } from 'react';
import {
  Plus,
  MessageCircle,
  Mail,
  Eye,
  Edit3,
  Trash2,
  FileText,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { campaignApi } from '../services/api';
import type { ChannelType, MessageTemplate } from '../types/campaign';
import { StatusBadge } from '../components/StatusBadge';
import { TemplateModal } from '../components/TemplateModal';

export const MessageTemplatesPage: React.FC = () => {
  const [channelFilter, setChannelFilter] = useState<'all' | ChannelType>('all');
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit' | 'view'>('create');
  const [activeTemplate, setActiveTemplate] = useState<MessageTemplate | null>(null);

  const loadTemplates = async (channel: 'all' | ChannelType) => {
    setLoading(true);
    try {
      const list = await campaignApi.getTemplates(channel === 'all' ? undefined : channel);
      setTemplates(list);
    } catch {
      toast.error('Failed to load templates');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTemplates(channelFilter);
  }, [channelFilter]);

  const handleDelete = async (tpl: MessageTemplate) => {
    if (!window.confirm(`Delete template "${tpl.name}"?`)) return;
    try {
      await campaignApi.deleteTemplate(tpl.id);
      toast.success('Template deleted');
      loadTemplates(channelFilter);
    } catch {
      toast.error('Failed to delete template');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Message Templates</h1>
          <p className="text-sm text-slate-500">
            Create and manage reusable WhatsApp Business and Email templates with dynamic variables.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTemplate(null);
              setModalMode('create');
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm"
          >
            <Plus size={16} /> New Template
          </button>
        </div>
      </div>

      {/* Channel Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
        {[
          { key: 'all', label: 'All Templates' },
          { key: 'whatsapp', label: 'WhatsApp Templates' },
          { key: 'email', label: 'Email Templates' },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setChannelFilter(tab.key as any)}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
              channelFilter === tab.key
                ? 'bg-indigo-600 text-white'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading templates...</div>
      ) : templates.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
          <FileText size={32} className="mx-auto text-slate-300 mb-3" />
          <p className="text-sm font-semibold text-slate-700">No templates found</p>
          <p className="text-xs text-slate-500 mt-1">
            Create a WhatsApp or Email template to use in campaigns.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between space-y-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
                      tpl.channel === 'whatsapp'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-blue-50 text-blue-700'
                    }`}
                  >
                    {tpl.channel === 'whatsapp' ? (
                      <MessageCircle size={13} />
                    ) : (
                      <Mail size={13} />
                    )}
                    {tpl.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}
                  </span>
                  <StatusBadge status={tpl.status} />
                </div>

                <div>
                  <h3 className="font-bold text-slate-900 text-base">{tpl.name}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Category: {tpl.category}</p>
                </div>

                {tpl.subject && (
                  <div className="text-xs bg-slate-50 px-3 py-2 rounded-lg border border-slate-100">
                    <span className="font-semibold text-slate-700">Subject:</span> {tpl.subject}
                  </div>
                )}

                <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-100 whitespace-pre-line line-clamp-4">
                  {tpl.messageBody}
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTemplate(tpl);
                      setModalMode('view');
                      setModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    <Eye size={13} /> View
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTemplate(tpl);
                      setModalMode('edit');
                      setModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg"
                  >
                    <Edit3 size={13} /> Edit
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(tpl)}
                  className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                  title="Delete Template"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <TemplateModal
        open={modalOpen}
        mode={modalMode}
        initialChannel={channelFilter === 'all' ? 'whatsapp' : channelFilter}
        template={activeTemplate}
        onClose={() => setModalOpen(false)}
        onSaved={() => loadTemplates(channelFilter)}
      />
    </div>
  );
};

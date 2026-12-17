import React, { useEffect, useState } from 'react';
import {
  Plus,
  MessageCircle,
  Mail,
  Eye,
  Edit3,
  Trash2,
  FileText,
  Search,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient, campaignApi } from '../services/api';
import type { ChannelType, MessageTemplate } from '../types/campaign';
import { StatusBadge } from '../components/StatusBadge';
import { TemplateModal } from '../components/TemplateModal';

// Send the pinned ID explicitly even while an older Render build is serving requests.
const CATALOG_WABA = '6b055e962a2060e0430d3ff6';

type Catalog = {
  source?: string;
  received?: number;
  warnings?: string[];
  error?: string;
  waba?: string;
  page: number;
  hasNext: boolean;
  templates: Array<{ id?: string; name: string; language: string; category: string; text: string }>;
};

export const MessageTemplatesPage: React.FC = () => {
  const [channelFilter, setChannelFilter] = useState<'all' | ChannelType>('all');
  const [search, setSearch] = useState('');
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit' | 'view'>('create');
  const [activeTemplate, setActiveTemplate] = useState<MessageTemplate | null>(null);

  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [syncing, setSyncing] = useState(false);
  const loadBody = async (current: Catalog, id: string) => {
    setSyncing(true);
    try {
      const { data } = await apiClient.get<Catalog>('/campaigns/templates', {
        params: { source: 'teleobi', waba: CATALOG_WABA, page: current.page, previewId: id },
      });
      const entry = data.templates?.find(item => item.id === id);
      if (data.source !== 'teleobi' || data.waba !== CATALOG_WABA || !entry?.text) {
        toast.error('No matching template body was returned.');
        return;
      }
      setCatalog(previous => previous !== current ? previous : {
        ...current, templates: current.templates.map(item => item.id === id ? entry : item),
      });
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Could not load the template body.');
    } finally {
      setSyncing(false);
    }
  };

  const loadTeleobi = async (page: number) => {
    setSyncing(true);
    try {
      const response = await apiClient.get<Catalog>('/campaigns/templates', {
        params: { source: 'teleobi', waba: CATALOG_WABA, page },
      });
      // Older servers ignore the source parameter and return local templates.
      const data = response.data.source === 'teleobi'
        ? response.data
        : (await apiClient.get<Catalog>('/campaigns/teleobi/templates', { params: { page, waba: CATALOG_WABA } })).data;
      if (data?.waba !== CATALOG_WABA) {
        setCatalog({ page, templates: [], hasNext: false,
          error: 'Teleobi did not confirm the selected WhatsApp account. Check the Render deployment.' });
        return;
      }
      if (!Array.isArray(data.templates) || data.page !== page || typeof data.hasNext !== 'boolean') {
        setCatalog({ page, templates: [], hasNext: false, error: 'Unexpected template list format.' });
        return;
      }
      setCatalog(data);
    } catch (error: any) {
      const message = error?.response?.status === 404
        ? 'Teleobi route unavailable. Check the latest FastMessage backend deploy on Render.'
        : error?.response?.data?.message || (error?.response?.status
          ? 'Template request failed (HTTP ' + error.response.status + ').'
          : 'No response from FastMessage. Check the connection and retry.');
      setCatalog({ page, templates: [], hasNext: false, error: message });
    } finally {
      setSyncing(false);
    }
  };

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

  const [importing, setImporting] = useState(false);
  const syncFromTeleobi = async (quiet = false) => {
    setImporting(true);
    try {
      const r = await campaignApi.syncTeleobiTemplates();
      if (!quiet || r.created || r.updated) {
        toast.success(`Teleobi: ${r.found} approved · ${r.created} new · ${r.updated} updated`);
      }
      if (r.warnings?.length && !quiet) toast(r.warnings.slice(0, 3).join(' · '));
      await loadTemplates(channelFilter);
    } catch (error: any) {
      if (!quiet) toast.error(error?.response?.data?.message || 'Teleobi sync failed');
    } finally {
      setImporting(false);
    }
  };

  useEffect(() => {
    loadTemplates(channelFilter);
  }, [channelFilter]);

  // Approved Teleobi templates appear here without creating them by hand.
  useEffect(() => { syncFromTeleobi(true); }, []);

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

  const query = search.trim().toLowerCase();
  const shown = query ? templates.filter(t => t.name.toLowerCase().includes(query)) : templates;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Message Templates</h1>
          <p className="text-sm text-slate-500">
            Create and manage reusable WhatsApp Business and Email templates with dynamic variables.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={importing} onClick={() => syncFromTeleobi()}
            className="rounded-lg border border-emerald-700 text-emerald-800 text-sm font-semibold px-4 py-2 disabled:opacity-50">
            {importing ? 'Syncing Teleobi…' : 'Sync Teleobi Templates'}
          </button>
          <button type="button" disabled={syncing} onClick={() => loadTeleobi(1)}
            className="rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold px-4 py-2 disabled:opacity-50">
            {syncing ? 'Loading…' : 'View Teleobi Templates'}
          </button>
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

      {catalog && (
        <section className="rounded-xl border bg-white p-5 space-y-4">
          <div className="flex justify-between gap-3">
            <h2 className="font-semibold">Approved Teleobi templates · Page {catalog.page}</h2>
            <button type="button" onClick={() => setCatalog(null)} disabled={syncing}>Close</button>
          </div>
          <p className="text-sm text-slate-500">Read-only preview. Use Sync Teleobi Templates to add them to your template list.</p>
          {catalog.waba && (
            <p className="text-sm font-medium">WhatsApp Business Account · …{catalog.waba.slice(-6)}</p>
          )}
          {catalog.error && (
            <div role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
              {catalog.error}
              <button type="button" className="ml-3 font-semibold underline" disabled={syncing}
                onClick={() => loadTeleobi(catalog.page)}>Retry</button>
            </div>
          )}
          {catalog.received !== undefined && (
            <p className="text-sm text-slate-600">
              {catalog.templates.length} approved previews from {catalog.received} records on this page.
            </p>
          )}
          {!!catalog.warnings?.length && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              Catalog notes — {catalog.warnings.join(' · ')}
            </p>
          )}
          {!catalog.error && !catalog.templates.length &&
            !catalog.warnings?.length && <p>No templates returned for this page.</p>}
          {catalog.templates.some(item => !Object.prototype.hasOwnProperty.call(item, 'id')) && (
            <p>Template IDs are missing. Check that Render has deployed the latest backend.</p>
          )}
          {catalog.templates.map((item, i) => (
            <article key={i} className="border-t pt-3 text-sm">
              <strong>{item.name}</strong> · {item.language || 'Language unavailable'} {item.category}
              {item.text ? (
                <p className="mt-1 text-slate-600 whitespace-pre-wrap break-words">{item.text}</p>
              ) : item.id ? (
                <button type="button" disabled={syncing} onClick={() => loadBody(catalog, item.id!)}
                  className="mt-2 block text-emerald-700 font-semibold disabled:opacity-50">
                  Load message preview
                </button>
              ) : (
                <p className="mt-1 text-slate-500">Preview unavailable.</p>
              )}
            </article>
          ))}
          <div className="flex gap-5 text-indigo-700 text-sm font-semibold">
            <button type="button" disabled={syncing || catalog.page <= 1} className="disabled:opacity-40"
              onClick={() => loadTeleobi(catalog.page - 1)}>Previous</button>
            <button type="button" disabled={syncing || !catalog.hasNext} className="disabled:opacity-40"
              onClick={() => loadTeleobi(catalog.page + 1)}>Next</button>
          </div>
        </section>
      )}

      {/* Channel Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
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
        <div className="relative w-full sm:w-auto sm:ml-auto">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search template by name"
            aria-label="Search template by name"
            className="w-full sm:w-64 pl-8 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200"
          />
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading templates...</div>
      ) : shown.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
          <FileText size={32} className="mx-auto text-slate-300 mb-3" />
          <p className="text-sm font-semibold text-slate-700">
            {templates.length && search.trim() ? `No template named "${search.trim()}"` : 'No templates found'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Create a WhatsApp or Email template to use in campaigns.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {shown.map((tpl) => (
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

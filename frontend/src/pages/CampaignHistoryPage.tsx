import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  MessageCircle,
  Mail,
  ExternalLink,
  RotateCw,
  ChevronLeft,
  ChevronRight,
  History,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { campaignApi } from '../services/api';
import type { Campaign } from '../types/campaign';
import { StatusBadge } from '../components/StatusBadge';

export const CampaignHistoryPage: React.FC = () => {
  const [items, setItems] = useState<Campaign[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [channel, setChannel] = useState('all');
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const loadHistory = async (targetPage = page) => {
    setLoading(true);
    try {
      const res = await campaignApi.listCampaigns({
        channel,
        status,
        search,
        page: targetPage,
        limit: 20,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(Math.max(1, res.totalPages));
    } catch {
      toast.error('Failed to load campaign history');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory(page);
  }, [page, channel, status]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    loadHistory(1);
  };

  const handleRetry = async (campaignId: string) => {
    try {
      const res = await campaignApi.retryCampaign(campaignId);
      toast.success(`Re-queued ${res.retriedCount} failed recipients`);
      loadHistory(page);
    } catch {
      toast.error('Failed to retry messages');
    }
  };

  const formatAudience = (src: string[]) => {
    if (!Array.isArray(src) || src.length === 0) return 'All Students';
    return src.map((s) => s.replace(/_/g, ' ')).join(', ');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Campaign History</h1>
          <p className="text-sm text-slate-500">
            Track all WhatsApp & Email campaigns, inspect delivery reports, and retry failed sends.
          </p>
        </div>
        <Link
          to="/admin/campaigns/create"
          className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm"
        >
          + New Campaign
        </Link>
      </div>

      <form
        onSubmit={handleSearch}
        className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center gap-3"
      >
        <div className="relative flex-1 min-w-[200px]">
          <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by campaign name..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300"
          />
        </div>
        <select
          value={channel}
          onChange={(e) => {
            setChannel(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="all">All Channels</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="email">Email</option>
        </select>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="all">All Statuses</option>
          <option value="Completed">Completed</option>
          <option value="Completed with Errors">Completed with Errors</option>
          <option value="Running">Running</option>
          <option value="Queued">Queued</option>
          <option value="Scheduled">Scheduled</option>
          <option value="Paused">Paused</option>
          <option value="Draft">Draft</option>
          <option value="Failed">Failed</option>
        </select>
        <button
          type="submit"
          className="px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
        >
          Search
        </button>
      </form>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Campaign Name</th>
                <th className="py-3 px-4">Channel</th>
                <th className="py-3 px-4">Template</th>
                <th className="py-3 px-4">Audience</th>
                <th className="py-3 px-4">Total Recipients</th>
                <th className="py-3 px-4">Sent</th>
                <th className="py-3 px-4">Delivered</th>
                <th className="py-3 px-4">Failed</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">View Report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-500">
                    Loading campaigns...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    <History size={28} className="mx-auto mb-2 text-slate-300" />
                    No campaigns match your filters.
                  </td>
                </tr>
              ) : (
                items.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-semibold text-slate-900">{c.campaignName}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                          c.channel === 'whatsapp'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {c.channel === 'whatsapp' ? (
                          <MessageCircle size={12} />
                        ) : (
                          <Mail size={12} />
                        )}
                        {c.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {c.template?.name || '-'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 capitalize">
                      {formatAudience(c.audienceSource)}
                    </td>
                    <td className="py-3 px-4 font-medium">{c.totalRecipients}</td>
                    <td className="py-3 px-4 text-slate-700">{c.sentCount}</td>
                    <td className="py-3 px-4 text-emerald-700 font-semibold">
                      {c.deliveredCount}
                    </td>
                    <td className="py-3 px-4 text-rose-600 font-semibold">{c.failedCount}</td>
                    <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                      {new Date(c.createdAt).toLocaleDateString('en-IN')}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StatusBadge status={c.campaignStatus} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {c.failedCount > 0 && (
                          <button
                            type="button"
                            onClick={() => handleRetry(c.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-700 bg-amber-50 hover:bg-amber-100 rounded-lg border border-amber-200"
                            title="Retry Failed Messages"
                          >
                            <RotateCw size={12} /> Retry
                          </button>
                        )}
                        <Link
                          to={`/admin/campaigns/${c.id}/report`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg"
                        >
                          View Report <ExternalLink size={12} />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span>
            Page {page} of {totalPages} ({total} campaigns)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="p-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="p-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

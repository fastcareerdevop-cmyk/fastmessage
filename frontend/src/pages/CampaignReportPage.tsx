import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Pause,
  Play,
  RotateCw,
  RefreshCw,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { campaignApi } from '../services/api';
import type { Campaign, CampaignRecipient } from '../types/campaign';
import { StatusBadge } from '../components/StatusBadge';

export const CampaignReportPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [recipients, setRecipients] = useState<CampaignRecipient[]>([]);
  const [logs, setLogs] = useState<
    Array<{ id: string; eventType: string; response: unknown; createdAt: string }>
  >([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalRecipientsFiltered, setTotalRecipientsFiltered] = useState(0);
  const [loading, setLoading] = useState(true);
  const [clicks, setClicks] = useState<{ total: number; byButton: Record<string, number> }>({ total: 0, byButton: {} });

  const loadReport = async (targetPage = page, silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const res = await campaignApi.getCampaignReport(id, {
        status: statusFilter,
        search,
        page: targetPage,
        limit: 50,
      });
      setCampaign(res.campaign);
      setRecipients(res.recipients);
      setClicks(res.buttonClicks || { total: 0, byButton: {} });
      setLogs(res.logs);
      setTotalPages(Math.max(1, res.pagination.totalPages));
      setTotalRecipientsFiltered(res.pagination.total);
    } catch {
      if (!silent) toast.error('Failed to load campaign report');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadReport(page);
  }, [id, statusFilter, page]);

  // Auto-poll every 3s while campaign is active
  useEffect(() => {
    if (!campaign || !['Queued', 'Running'].includes(campaign.campaignStatus)) return;
    const timer = setInterval(() => {
      loadReport(page, true);
    }, 3000);
    return () => clearInterval(timer);
  }, [campaign?.campaignStatus, page]);

  const handlePause = async () => {
    if (!id) return;
    try {
      await campaignApi.pauseCampaign(id);
      toast.success('Campaign paused');
      loadReport(page);
    } catch {
      toast.error('Failed to pause campaign');
    }
  };

  const handleResume = async () => {
    if (!id) return;
    try {
      await campaignApi.resumeCampaign(id);
      toast.success('Campaign resumed');
      loadReport(page);
    } catch {
      toast.error('Failed to resume campaign');
    }
  };

  const handleRetry = async () => {
    if (campaign?.channel === 'whatsapp' && !window.confirm('Check any uncertain requests with the provider first. Retry all failed messages?')) return;
    if (!id) return;
    try {
      const res = await campaignApi.retryCampaign(id);
      toast.success(`Re-queued ${res.retriedCount} failed recipients`);
      loadReport(page);
    } catch {
      toast.error('Failed to retry failed messages');
    }
  };

  if (loading && !campaign) {
    return <div className="py-12 text-center text-sm text-slate-500">Loading campaign report...</div>;
  }

  if (!campaign) {
    return <div className="py-12 text-center text-sm text-rose-600">Campaign not found.</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            to="/admin/campaigns/history"
            className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-bold text-slate-900">{campaign.campaignName}</h1>
              <StatusBadge status={campaign.campaignStatus} />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Channel: <span className="uppercase font-semibold">{campaign.channel}</span> •
              Template: {campaign.template?.name || '-'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadReport(page)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw size={14} /> Refresh
          </button>

          {['Queued', 'Running'].includes(campaign.campaignStatus) && (
            <button
              type="button"
              onClick={handlePause}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100"
            >
              <Pause size={14} /> Pause
            </button>
          )}

          {campaign.campaignStatus === 'Paused' && (
            <button
              type="button"
              onClick={handleResume}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
            >
              <Play size={14} /> Resume
            </button>
          )}

          {campaign.failedCount > 0 && (
            <button
              type="button"
              onClick={handleRetry}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
            >
              <RotateCw size={14} /> Retry Failed Messages
            </button>
          )}
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">Total Recipients</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{campaign.totalRecipients}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-blue-600">Sent</div>
          <div className="text-2xl font-bold text-blue-700 mt-1">{campaign.sentCount}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-emerald-600">Delivered</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{campaign.deliveredCount}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-rose-600">Failed / Skipped</div>
          <div className="text-2xl font-bold text-rose-600 mt-1">{campaign.failedCount}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-amber-600">Pending</div>
          <div className="text-2xl font-bold text-amber-600 mt-1">{campaign.pendingCount}</div>
        </div>
      </div>

      {/* Filters */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          loadReport(1);
        }}
        className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap gap-3 items-center"
      >
        <div className="relative flex-1 min-w-[200px]">
          <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search recipient name, mobile, email..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="all">All Delivery Statuses</option>
          <option value="delivered">Delivered</option>
          <option value="sent">Sent</option>
          <option value="pending">Pending</option>
          <option value="sending">Sending</option>
          <option value="failed">Failed</option>
          <option value="skipped">Skipped</option>
          {campaign.channel === 'whatsapp' && <>
            <option value="clicked">Clicked a button</option>
            <option value="not_clicked">No button clicked</option>
            {Object.keys(clicks.byButton).map(b => <option key={b} value={'button:' + b}>Clicked: {b}</option>)}
          </>}
        </select>
        <button
          type="submit"
          className="px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg"
        >
          Filter
        </button>
      </form>

      {campaign.channel === 'whatsapp' && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 text-sm flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-800">Button clicks: {clicks.total}</span>
          {Object.entries(clicks.byButton).map(([b, n]) => (
            <button key={b} type="button" onClick={() => { setStatusFilter('button:' + b); setPage(1); }}
              className="rounded-full bg-indigo-50 text-indigo-700 px-3 py-1 text-xs font-semibold hover:bg-indigo-100">
              {b} · {n}
            </button>
          ))}
          {!clicks.total && <span className="text-xs text-slate-500">
            No clicks yet. Clicks appear here for campaigns that chose a flow copied on the Button Replies & Flows page.</span>}
        </div>
      )}

      {/* Recipients Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">Contact</th>
                <th className="py-3 px-4">Course / City</th>
                <th className="py-3 px-4">Rendered Message</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Provider ID / Error</th>
                {campaign.channel === 'whatsapp' && <th className="py-3 px-4">Button clicked</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recipients.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{r.studentName}</div>
                    <div className="text-xs text-slate-400">{r.registrationId || '-'}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700">
                    <div>{r.mobile || '-'}</div>
                    <div className="text-slate-500">{r.email || '-'}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700">
                    <div>{r.course || '-'}</div>
                    <div className="text-slate-500">{r.city || '-'}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 max-w-xs truncate">
                    {r.messageContent}
                  </td>
                  <td className="py-3 px-4">
                    <StatusBadge status={r.deliveryStatus} />
                    {r.sentAt && <div className="text-xs text-slate-500">
                      {new Date(r.sentAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                    </div>}
                    {campaign.channel === 'whatsapp' && r.deliveryStatus === 'sent' &&
                      <div className="text-xs text-slate-500">Delivery unconfirmed</div>}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {r.errorMessage ? (
                      <span className="text-rose-600">{r.errorMessage}</span>
                    ) : (
                      <span className="text-slate-500 font-mono">{r.providerMessageId || '-'}</span>
                    )}
                  </td>
                  {campaign.channel === 'whatsapp' && (
                    <td className="py-3 px-4 text-xs">
                      {r.buttonClick ? (
                        <>
                          <div className="font-semibold text-indigo-700">{r.buttonClick.button}</div>
                          <div className="text-slate-500">
                            {new Date(r.buttonClick.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                          </div>
                        </>
                      ) : <span className="text-slate-400">-</span>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span>
            Page {page} of {totalPages} ({totalRecipientsFiltered} recipients)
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

      {/* Audit Logs */}
      {logs.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Campaign Audit Logs</h3>
          <div className="space-y-2 max-h-60 overflow-y-auto text-xs">
            {logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-100"
              >
                <span className="font-semibold text-slate-700 uppercase">{log.eventType}</span>
                {((log.response as any)?.buttonKeyword || (log.response as any)?.raw?.buttonKeyword) && (
                  <span className="rounded bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700">
                    Button keyword: {(log.response as any).buttonKeyword || (log.response as any).raw.buttonKeyword}
                  </span>
                )}
                <span className="text-slate-500 font-mono truncate max-w-xl">
                  {JSON.stringify(log.response)}
                </span>
                <span className="text-slate-400">
                  {new Date(log.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
